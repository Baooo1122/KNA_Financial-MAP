// ============================================================================
// KNA FINANCE HUB V4.2 — UNIFIED WEB FETCH API ROUTER
// Chạy đồng nhất trên:
// 1. Cloudflare Workers (src/worker.ts · nodejs_compat + ASSETS run_worker_first: ["/api/*"])
// 2. Node.js / Express (server.ts · Google AI Studio & local development)
//
// Đặc tính bắt buộc:
// - Không phụ thuộc Express, Vite hay filesystem cục bộ.
// - Mọi endpoint /api/* LUÔN trả JSON chuẩn { ok, data, requestId, timestamp }
//   hoặc { ok: false, error: { code, message }, requestId, timestamp } (kèm các field tương thích ngược).
// - Tuyệt đối không để SPA fallback trả index.html cho /api/*.
// - Bảo vệ các tuyến Google Sheets & Tài chính bằng Firebase ID Token + RBAC + Source Allowlist.
// ============================================================================

import crypto from 'node:crypto';
import { computeReportAggregateSnapshot } from '../domain/reportAggregation.ts';
import { SyncHttpError } from '../domain/syncReliability.ts';
import {
  DATA_SOURCE_ORDER,
  getConfiguredSourceUrlFromWorkspace,
  OFFICIAL_LIVE_KNA_ENTITIES,
  validateGoogleSheetSourceUrl,
  type DataSourceKey,
  type DataSourceRegistryItem,
} from '../domain/sourceRegistry.ts';
import type {
  ApprovedReceivableReduction,
  BankAccountRecord,
  ContractRecord,
  ExpenseRecord,
  InvestmentRecord,
  ReceiptAllocationRecord,
  ReconciliationAllocationOverride,
  SheetRowValidationIssue,
  TabDataQualityReport,
  TransactionRecord,
  UnpublishedSnapshotNotice,
  WorkspaceConfig,
} from '../domain/types.ts';
import type { CfoSourceFileKey } from '../domain/cfoExtensions.ts';
import { fetchCfoExtensionsFromGoogleSheets } from '../lib/cfoSheetsParser.ts';
import { fetchNineTabFinancialOverviewReadOnly } from '../lib/financialOverviewSheetsReader.ts';
import {
  getServerSyncCapabilities,
  mintServerServiceAccountAccessToken,
  runServerSyncPreparation,
  verifySchedulerSecret,
} from './syncOrchestrator.ts';
import type { QuickEntryDraft, QuickEntryMode } from '../domain/quickEntryParser.ts';
import { parseQuickEntryWithGeminiHybrid } from './quickEntryAi.ts';
import type { CommonFundChatDraft } from '../domain/commonFundChat.ts';
import { parseCommonFundChatWithGeminiHybrid } from './commonFundChatAi.ts';
import {
  generateExecutiveReportNarrative,
  type ExecutiveNarrativeInput,
} from './executiveReportAi.ts';
import {
  authorizeProjectActionServer,
  buildServerScopedContractsForMember,
  filterNineTabBundleByMemberScope,
  generateServerInvitationToken,
  hasServerFinancialReadAccess,
  releaseApprovalDecisionLock,
  tryAcquireApprovalDecisionLock,
  verifyFirebaseIdToken,
  type ProjectServerAction,
  type VerifiedFirebaseCaller,
} from './authMiddleware.ts';
import {
  executeClosingPriceSheetWrite,
  executeCommonFundSheetWrite,
  executeInvestmentAccountSheetWrite,
  executeInvestmentSheetWrite,
  executeStockTransactionSheetWrite,
  executeTermDepositSheetWrite,
  getSheetWriteStatusByIdempotencyKey,
  type CommonFundSheetWritePayload,
  type InvestmentSheetWritePayload,
} from './sheetsWriteService.ts';
import {
  inspectDataSourcesReadOnly,
  syncDataSourcesServer,
} from './sourceRegistryService.ts';
import type {
  InvestmentAccountSheetPayload,
  StockClosingPriceSheetPayload,
  StockTransactionSheetPayload,
  TermDepositSheetPayload,
} from '../domain/investmentSheetsSchema.ts';
import type {
  ProjectMembership,
  ProjectRecord,
  ProjectTask,
  ProjectTaskStatus,
} from '../domain/projectManagement.ts';
import {
  DEFAULT_INVITATION_TTL_HOURS,
  evaluateEffectivePermissions,
  hashInvitationToken,
  processApprovalDecision,
  PRODUCTION_DOMAIN_URL,
  reviseApprovalRequestContent,
  validateAccessRequestSubmission,
  validateInvitationAcceptance,
  validateMemberGovernanceAction,
  type AccessRequestRecord,
  type ApprovalPolicyRecord,
  type ApprovalRequestRecord,
  type IamModuleId,
  type IamRoleId,
  type MemberInvitationRecord,
  type WorkspaceMemberRecord,
} from '../domain/iamV22.ts';

export const APP_VERSION = '4.2.0';

export interface WorkerRuntimeEnv {
  ASSETS?: { fetch: (request: Request | URL | string) => Promise<Response> };
  APP_ENV?: string;
  APP_VERSION?: string;
  NODE_ENV?: string;
  FIREBASE_PROJECT_ID?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GOOGLE_SERVICE_ACCOUNT_JSON?: string;
  GOOGLE_SERVICE_ACCOUNT_EMAIL?: string;
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?: string;
  SYNC_SCHEDULER_SECRET?: string;
  SERVER_SYNC_SPREADSHEET_URL?: string;
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
  ALLOW_LIVE_SHEETS_WRITE?: string;
  CLOUDFLARE_WORKER?: string;
  [key: string]: unknown;
}

export interface ApiRouterOptions {
  env?: WorkerRuntimeEnv;
  runtime?: 'cloudflare_worker' | 'node_express';
  verifyIdTokenImpl?: (token: string) => Promise<VerifiedFirebaseCaller>;
}

const SYNCABLE_ENV_KEYS = [
  'APP_ENV',
  'APP_VERSION',
  'NODE_ENV',
  'FIREBASE_PROJECT_ID',
  'GEMINI_API_KEY',
  'GEMINI_MODEL',
  'GOOGLE_SERVICE_ACCOUNT_JSON',
  'GOOGLE_SERVICE_ACCOUNT_EMAIL',
  'GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY',
  'SYNC_SCHEDULER_SECRET',
  'SERVER_SYNC_SPREADSHEET_URL',
  'FIREBASE_SERVICE_ACCOUNT_JSON',
  'ALLOW_LIVE_SHEETS_WRITE',
  'CLOUDFLARE_WORKER',
] as const;

export function syncWorkerEnvToProcessEnv(env?: WorkerRuntimeEnv): void {
  if (!env || typeof process === 'undefined' || !process.env) return;
  for (const key of SYNCABLE_ENV_KEYS) {
    const val = env[key];
    if (typeof val === 'string' && val.length > 0) {
      process.env[key] = val;
    }
  }
}

function generateRequestId(): string {
  try {
    return crypto.randomUUID().slice(0, 12);
  } catch {
    return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  }
}

function jsonOk(
  data: Record<string, unknown>,
  requestId: string,
  legacyFields: Record<string, unknown> = {},
  status = 200,
): Response {
  const timestamp = new Date().toISOString();
  const payload = {
    ok: true,
    data,
    ...legacyFields,
    requestId,
    timestamp,
  };
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Request-Id': requestId,
    },
  });
}

function jsonError(
  status: number,
  code: string,
  message: string,
  requestId: string,
  extra: Record<string, unknown> = {},
): Response {
  const timestamp = new Date().toISOString();
  const payload = {
    ok: false,
    error: {
      code,
      message,
    },
    code,
    message,
    ...extra,
    requestId,
    timestamp,
  };
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Request-Id': requestId,
    },
  });
}

async function readJsonBody<T>(request: Request): Promise<{ ok: true; body: T } | { ok: false }> {
  try {
    const text = await request.text();
    if (!text.trim()) {
      return { ok: true, body: {} as T };
    }
    const parsed = JSON.parse(text) as T;
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false };
    }
    return { ok: true, body: parsed };
  } catch {
    return { ok: false };
  }
}

function extractBearerToken(request: Request): string {
  const authHeader = request.headers.get('authorization') || '';
  return authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
}

function extractFirebaseIdToken(request: Request): string {
  const explicit = (request.headers.get('x-firebase-id-token') || '').trim();
  if (explicit) return explicit;
  const bearer = extractBearerToken(request);
  // JWT có 3 đoạn tách bằng dấu chấm
  if (bearer && bearer.split('.').length === 3) {
    return bearer;
  }
  return '';
}

function extractGoogleSheetsToken(request: Request): string {
  const explicit = (request.headers.get('x-google-sheets-token') || '').trim();
  if (explicit) return explicit;
  const bearer = extractBearerToken(request);
  // Google OAuth2 access tokens không phải JWT 3 đoạn (thường bắt đầu ya29.)
  if (bearer && bearer.split('.').length !== 3) {
    return bearer;
  }
  return '';
}

async function requireVerifiedFirebaseToken(
  request: Request,
  requestId: string,
  verifyImpl: (token: string) => Promise<VerifiedFirebaseCaller>,
): Promise<{ ok: true; caller: VerifiedFirebaseCaller } | { ok: false; response: Response }> {
  const idToken = extractFirebaseIdToken(request);
  if (!idToken) {
    return {
      ok: false,
      response: jsonError(
        401,
        'FIREBASE_AUTH_REQUIRED',
        'Yêu cầu phải kèm Firebase ID Token hợp lệ để truy cập dữ liệu tài chính KNA.',
        requestId,
      ),
    };
  }
  try {
    const caller = await verifyImpl(idToken);
    return { ok: true, caller };
  } catch (err) {
    return {
      ok: false,
      response: jsonError(
        401,
        'INVALID_FIREBASE_TOKEN',
        err instanceof Error ? err.message : 'Firebase ID Token không hợp lệ hoặc đã hết hạn.',
        requestId,
      ),
    };
  }
}

function validateMemberFinancialScope(
  memberScope: WorkspaceMemberRecord | null | undefined,
  caller: VerifiedFirebaseCaller | null,
  requestId: string,
): { ok: true } | { ok: false; response: Response } {
  if (!memberScope) return { ok: true };

  if (caller) {
    const matchesIdentity =
      caller.uid === memberScope.uid ||
      caller.email.toLowerCase() === memberScope.email.trim().toLowerCase();
    if (!matchesIdentity) {
      return {
        ok: false,
        response: jsonError(
          403,
          'ACTOR_TOKEN_MISMATCH',
          'Phiên đăng nhập Firebase không khớp với hồ sơ thành viên đang yêu cầu dữ liệu.',
          requestId,
        ),
      };
    }
  }

  if (memberScope.status !== 'ACTIVE') {
    return {
      ok: false,
      response: jsonError(
        403,
        'ACTOR_INACTIVE',
        'Tài khoản không ở trạng thái hoạt động nên không có quyền truy cập nguồn dữ liệu tài chính.',
        requestId,
      ),
    };
  }
  const eff = evaluateEffectivePermissions(memberScope);
  if (!eff.isActive) {
    return {
      ok: false,
      response: jsonError(
        403,
        'ACCESS_EXPIRED',
        'Phạm vi quyền truy cập đã hết hạn hoặc bị vô hiệu hóa.',
        requestId,
      ),
    };
  }
  if (!hasServerFinancialReadAccess(memberScope)) {
    return {
      ok: false,
      response: jsonError(
        403,
        'FORBIDDEN_FINANCIAL_SOURCES',
        'Tài khoản không có quyền truy cập nguồn dữ liệu tài chính Google Sheets ngoài phạm vi được cấp.',
        requestId,
      ),
    };
  }
  return { ok: true };
}

function collectAllowedSpreadsheetIds(workspace: WorkspaceConfig): Set<string> {
  const allowed = new Set<string>();
  const candidates: Array<string | undefined> = [
    workspace.liveSheetUrl,
    workspace.masterSheetUrl,
    workspace.driveLinks?.department?.url,
    workspace.driveLinks?.accounting?.url,
    workspace.driveLinks?.shared_fund?.url,
    workspace.driveLinks?.investment?.url,
    workspace.driveLinks?.finance?.url,
  ];
  for (const raw of candidates) {
    const v = validateGoogleSheetSourceUrl(raw);
    if (v.kind === 'valid' && v.spreadsheetId) {
      allowed.add(v.spreadsheetId);
    }
  }
  return allowed;
}

function isUrlAllowedByWorkspace(url: string | undefined, allowedIds: Set<string>): boolean {
  const trimmed = (url || '').trim();
  if (!trimmed) return true;
  const v = validateGoogleSheetSourceUrl(trimmed);
  if (v.kind !== 'valid' || !v.spreadsheetId) return false;
  return allowedIds.has(v.spreadsheetId);
}

async function resolveGoogleSheetsAccessToken(request: Request): Promise<string> {
  // Ưu tiên Google Service Account phía server (hỗ trợ nhân viên đăng nhập Email/Password),
  // fallback sang Google OAuth Access Token của Quản trị viên nếu chưa gắn Service Account.
  const saToken = await mintServerServiceAccountAccessToken();
  if (saToken) return saToken;
  return extractGoogleSheetsToken(request);
}

export async function handleApiRequest(
  request: Request,
  options: ApiRouterOptions = {},
): Promise<Response> {
  syncWorkerEnvToProcessEnv(options.env);
  const requestId = generateRequestId();
  const verifyImpl = options.verifyIdTokenImpl ?? verifyFirebaseIdToken;
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();

  const environment =
    options.env?.APP_ENV ||
    (typeof process !== 'undefined' ? process.env.APP_ENV || process.env.NODE_ENV : undefined) ||
    'production';
  const appVersion = options.env?.APP_VERSION || APP_VERSION;

  try {
    // ------------------------------------------------------------------------
    // 1. GET /api/health — Tối thiểu, an toàn tuyệt đối (không lộ secret/token)
    // ------------------------------------------------------------------------
    if (pathname === '/api/health') {
      if (method !== 'GET' && method !== 'HEAD') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ phương thức GET cho /api/health.', requestId);
      }
      const healthData = {
        status: 'available',
        available: true,
        service: 'kna-finance-hub',
        version: appVersion,
        environment,
      };
      return jsonOk(healthData, requestId, {
        service: healthData.service,
        version: healthData.version,
        environment: healthData.environment,
      });
    }

    // ------------------------------------------------------------------------
    // 2. GET /api/sync/capabilities
    // ------------------------------------------------------------------------
    if (pathname === '/api/sync/capabilities') {
      if (method !== 'GET') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ GET.', requestId);
      }
      const capabilities = getServerSyncCapabilities();
      return jsonOk({ capabilities }, requestId, { capabilities });
    }

    // ------------------------------------------------------------------------
    // 3. POST /api/sources/inspect — Kiểm tra kết nối 4 nguồn Google Sheets (100% READ-ONLY)
    // ------------------------------------------------------------------------
    if (pathname === '/api/sources/inspect') {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const authCheck = await requireVerifiedFirebaseToken(request, requestId, verifyImpl);
      if (!authCheck.ok) return authCheck.response;

      const parsed = await readJsonBody<{
        workspace?: WorkspaceConfig;
        sourceKeys?: DataSourceKey[];
        memberScope?: WorkspaceMemberRecord | null;
        previousItems?: Partial<Record<DataSourceKey, DataSourceRegistryItem>>;
      }>(request);
      if (!parsed.ok || !parsed.body.workspace || !Array.isArray(parsed.body.workspace.entities)) {
        return jsonError(400, 'INVALID_PAYLOAD', 'Thiếu cấu hình workspace hợp lệ để kiểm tra nguồn dữ liệu.', requestId);
      }

      const scopeCheck = validateMemberFinancialScope(
        parsed.body.memberScope,
        authCheck.caller,
        requestId,
      );
      if (!scopeCheck.ok) return scopeCheck.response;

      const accessToken = await resolveGoogleSheetsAccessToken(request);
      const summary = await inspectDataSourcesReadOnly({
        workspace: parsed.body.workspace,
        sourceKeys: Array.isArray(parsed.body.sourceKeys) ? parsed.body.sourceKeys : undefined,
        accessToken,
        memberScope: parsed.body.memberScope ?? null,
        previousItems: parsed.body.previousItems,
      });

      return jsonOk({ summary }, requestId, { summary });
    }

    // ------------------------------------------------------------------------
    // 4. POST /api/sources/sync — Đồng bộ độc lập 1 nguồn hoặc tất cả nguồn hợp lệ (MULTI_SOURCE)
    // ------------------------------------------------------------------------
    if (pathname === '/api/sources/sync') {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const authCheck = await requireVerifiedFirebaseToken(request, requestId, verifyImpl);
      if (!authCheck.ok) return authCheck.response;

      const parsed = await readJsonBody<{
        workspace?: WorkspaceConfig;
        sourceKeys?: DataSourceKey[];
        memberScope?: WorkspaceMemberRecord | null;
        previousItems?: Partial<Record<DataSourceKey, DataSourceRegistryItem>>;
      }>(request);
      if (!parsed.ok || !parsed.body.workspace || !Array.isArray(parsed.body.workspace.entities)) {
        return jsonError(400, 'INVALID_PAYLOAD', 'Thiếu cấu hình workspace hợp lệ để đồng bộ nguồn dữ liệu.', requestId);
      }

      const scopeCheck = validateMemberFinancialScope(
        parsed.body.memberScope,
        authCheck.caller,
        requestId,
      );
      if (!scopeCheck.ok) return scopeCheck.response;

      const accessToken = await resolveGoogleSheetsAccessToken(request);
      const syncResult = await syncDataSourcesServer({
        workspace: parsed.body.workspace,
        sourceKeys: Array.isArray(parsed.body.sourceKeys) ? parsed.body.sourceKeys : undefined,
        accessToken,
        memberScope: parsed.body.memberScope ?? null,
        previousItems: parsed.body.previousItems,
      });

      return jsonOk(syncResult as unknown as Record<string, unknown>, requestId, {
        summary: syncResult.summary,
        syncedKeys: syncResult.syncedKeys,
        nineTabBundle: syncResult.nineTabBundle,
        cfoBundle: syncResult.cfoBundle,
        warnings: syncResult.warnings,
        syncedAt: syncResult.syncedAt,
      });
    }

    // ------------------------------------------------------------------------
    // 5. POST /api/sync/prepare — Legacy single-file 5-tab sync
    // ------------------------------------------------------------------------
    if (pathname === '/api/sync/prepare') {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const authCheck = await requireVerifiedFirebaseToken(request, requestId, verifyImpl);
      if (!authCheck.ok) return authCheck.response;

      const parsed = await readJsonBody<{
        sheetUrl?: string;
        actorEmail?: string;
        syncBatchId?: string;
        targetVersion?: number;
        workspace?: WorkspaceConfig;
        referenceDateISO?: string;
        existingContracts?: ContractRecord[];
        existingExpenses?: ExpenseRecord[];
        existingTransactions?: TransactionRecord[];
        existingReceiptAllocations?: ReceiptAllocationRecord[];
        existingInvestments?: InvestmentRecord[];
        existingBankAccounts?: BankAccountRecord[];
        allBeforeFirestoreComplete?: boolean;
        incompleteFirestoreLabels?: string[];
        memberScope?: WorkspaceMemberRecord | null;
      }>(request);

      const body = parsed.ok ? parsed.body : null;
      if (
        !body ||
        typeof body.sheetUrl !== 'string' ||
        typeof body.syncBatchId !== 'string' ||
        !/^[a-zA-Z0-9_-]{4,128}$/.test(body.syncBatchId) ||
        typeof body.targetVersion !== 'number' ||
        !Number.isInteger(body.targetVersion) ||
        body.targetVersion < 1 ||
        !body.workspace ||
        !Array.isArray(body.workspace.entities) ||
        typeof body.referenceDateISO !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(body.referenceDateISO) ||
        !Array.isArray(body.existingContracts) ||
        !Array.isArray(body.existingExpenses) ||
        !Array.isArray(body.existingTransactions) ||
        !Array.isArray(body.existingReceiptAllocations) ||
        !Array.isArray(body.existingInvestments) ||
        !Array.isArray(body.existingBankAccounts)
      ) {
        return jsonError(
          400,
          'INVALID_SYNC_PAYLOAD',
          'Dữ liệu đầu vào yêu cầu đồng bộ máy chủ không hợp lệ.',
          requestId,
          { stage: 'validate_structure' },
        );
      }

      const scopeCheck = validateMemberFinancialScope(body.memberScope, authCheck.caller, requestId);
      if (!scopeCheck.ok) return scopeCheck.response;

      const urlValidation = validateGoogleSheetSourceUrl(body.sheetUrl);
      if (urlValidation.kind !== 'valid') {
        return jsonError(
          400,
          urlValidation.kind === 'drive_folder' ? 'DRIVE_FOLDER_URL_BLOCKED' : 'INVALID_SHEET_URL',
          urlValidation.message || 'Đường dẫn Google Sheet không hợp lệ.',
          requestId,
          { stage: 'validate_structure' },
        );
      }

      const allowedIds = collectAllowedSpreadsheetIds(body.workspace);
      if (allowedIds.size > 0 && !isUrlAllowedByWorkspace(body.sheetUrl, allowedIds)) {
        return jsonError(
          403,
          'UNCONFIGURED_SPREADSHEET_URL',
          'Backend chỉ cho phép đồng bộ đường dẫn Google Sheets đã được Quản trị viên cấu hình.',
          requestId,
        );
      }

      const bearerToken = extractGoogleSheetsToken(request) || undefined;
      const prepared = await runServerSyncPreparation({
        sheetUrl: body.sheetUrl,
        userBearerToken: bearerToken,
        actorEmail: authCheck.caller.email,
        syncBatchId: body.syncBatchId,
        targetVersion: body.targetVersion,
        workspace: body.workspace,
        referenceDateISO: body.referenceDateISO,
        existingContracts: body.existingContracts,
        existingExpenses: body.existingExpenses,
        existingTransactions: body.existingTransactions,
        existingReceiptAllocations: body.existingReceiptAllocations,
        existingInvestments: body.existingInvestments,
        existingBankAccounts: body.existingBankAccounts,
        allBeforeFirestoreComplete: Boolean(body.allBeforeFirestoreComplete),
        incompleteFirestoreLabels: Array.isArray(body.incompleteFirestoreLabels)
          ? body.incompleteFirestoreLabels.slice(0, 10)
          : undefined,
      });

      return jsonOk({ prepared }, requestId, { prepared });
    }

    // ------------------------------------------------------------------------
    // 6. POST /api/sync/scheduler
    // ------------------------------------------------------------------------
    if (pathname === '/api/sync/scheduler') {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const capabilities = getServerSyncCapabilities();
      const providedSecret = request.headers.get('x-sync-scheduler-secret') || undefined;

      if (!capabilities.serverSchedulerConfigured) {
        return jsonError(
          501,
          'SERVER_SCHEDULER_NOT_CONFIGURED',
          'Bộ lập lịch đồng bộ phía máy chủ chưa được cấu hình (thiếu SYNC_SCHEDULER_SECRET hoặc SERVER_SYNC_SPREADSHEET_URL).',
          requestId,
          { capabilities },
        );
      }
      if (!verifySchedulerSecret(providedSecret)) {
        return jsonError(
          401,
          'INVALID_SCHEDULER_SECRET',
          'Khóa xác thực X-Sync-Scheduler-Secret không hợp lệ.',
          requestId,
        );
      }
      if (!capabilities.serverServiceAccountConfigured || !capabilities.firestoreServerWriterConfigured) {
        return jsonError(
          501,
          'SERVER_AUTONOMOUS_INTEGRATION_INCOMPLETE',
          'Môi trường hiện tại thiếu quyền đọc Google Sheets bằng Service Account hoặc quyền ghi Firestore phía máy chủ.',
          requestId,
          { capabilities },
        );
      }
      return jsonError(
        501,
        'SERVER_WRITER_ADAPTER_REQUIRED',
        'Đã nhận tín hiệu Scheduler hợp lệ; cần nối adapter ghi Firestore Admin SDK tại môi trường GCP riêng để chốt lô nền.',
        requestId,
        { capabilities },
      );
    }

    // ------------------------------------------------------------------------
    // 7. POST /api/reports/aggregate
    // ------------------------------------------------------------------------
    if (pathname === '/api/reports/aggregate') {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const parsed = await readJsonBody<{
        workspace?: WorkspaceConfig;
        contracts?: ContractRecord[];
        expenses?: ExpenseRecord[];
        bankAccounts?: BankAccountRecord[];
        transactions?: TransactionRecord[];
        receiptAllocations?: ReceiptAllocationRecord[];
        investments?: InvestmentRecord[];
        referenceDateISO?: string;
        syncVersion?: number;
        sourceSpreadsheetTitle?: string;
        tabReports?: TabDataQualityReport[];
        validationIssues?: SheetRowValidationIssue[];
        unpublishedSync?: UnpublishedSnapshotNotice;
        reconciliationOverrides?: ReconciliationAllocationOverride[];
        approvedReductions?: ApprovedReceivableReduction[];
        memberScope?: WorkspaceMemberRecord | null;
      }>(request);

      const body = parsed.ok ? parsed.body : null;
      if (body?.memberScope && !hasServerFinancialReadAccess(body.memberScope)) {
        return jsonError(
          403,
          'FORBIDDEN_FINANCIAL_AGGREGATE',
          'Tài khoản không có quyền truy cập tổng hợp số liệu tài chính (P04-only hoặc đã bị thu hồi quyền).',
          requestId,
        );
      }

      if (
        !body ||
        !body.workspace ||
        !Array.isArray(body.workspace.entities) ||
        !Array.isArray(body.contracts) ||
        !Array.isArray(body.expenses) ||
        !Array.isArray(body.bankAccounts) ||
        !Array.isArray(body.transactions) ||
        !Array.isArray(body.receiptAllocations) ||
        !Array.isArray(body.investments) ||
        typeof body.referenceDateISO !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(body.referenceDateISO)
      ) {
        return jsonError(400, 'INVALID_AGGREGATE_PAYLOAD', 'Dữ liệu đầu vào tổng hợp báo cáo không hợp lệ.', requestId);
      }

      const aggregate = computeReportAggregateSnapshot({
        workspace: body.workspace,
        contracts: body.contracts,
        expenses: body.expenses,
        bankAccounts: body.bankAccounts,
        transactions: body.transactions,
        receiptAllocations: body.receiptAllocations,
        investments: body.investments,
        referenceDateISO: body.referenceDateISO,
        syncVersion:
          typeof body.syncVersion === 'number' && Number.isFinite(body.syncVersion)
            ? body.syncVersion
            : 0,
        computedBy: 'backend_api',
        sourceSpreadsheetTitle:
          typeof body.sourceSpreadsheetTitle === 'string'
            ? body.sourceSpreadsheetTitle
            : undefined,
        tabReports: Array.isArray(body.tabReports) ? body.tabReports : undefined,
        validationIssues: Array.isArray(body.validationIssues)
          ? body.validationIssues.slice(0, 200)
          : undefined,
        unpublishedSync:
          body.unpublishedSync && typeof body.unpublishedSync === 'object'
            ? body.unpublishedSync
            : undefined,
        reconciliationOverrides: Array.isArray(body.reconciliationOverrides)
          ? body.reconciliationOverrides
          : undefined,
        approvedReductions: Array.isArray(body.approvedReductions)
          ? body.approvedReductions
          : undefined,
      });

      return jsonOk({ aggregate }, requestId, { aggregate });
    }

    // ------------------------------------------------------------------------
    // 8. POST /api/sync/cfo-extensions
    // ------------------------------------------------------------------------
    if (pathname === '/api/sync/cfo-extensions') {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const authCheck = await requireVerifiedFirebaseToken(request, requestId, verifyImpl);
      if (!authCheck.ok) return authCheck.response;

      const parsed = await readJsonBody<{
        sourceUrls?: Array<{ url?: string; sourceHint?: CfoSourceFileKey }>;
        workspace?: WorkspaceConfig;
        memberScope?: WorkspaceMemberRecord | null;
      }>(request);

      const body = parsed.ok ? parsed.body : null;
      if (!body || !body.workspace || !Array.isArray(body.workspace.entities)) {
        return jsonError(400, 'INVALID_PAYLOAD', 'Thiếu thông tin workspace hoặc danh mục pháp nhân.', requestId);
      }

      const scopeCheck = validateMemberFinancialScope(body.memberScope, authCheck.caller, requestId);
      if (!scopeCheck.ok) return scopeCheck.response;

      const accessToken = await resolveGoogleSheetsAccessToken(request);
      if (!accessToken) {
        return jsonError(
          401,
          'GOOGLE_TOKEN_REQUIRED',
          'Chưa có Google Access Token hoặc Service Account hợp lệ để đọc các tab mở rộng.',
          requestId,
        );
      }

      // Chỉ chấp nhận các URL nằm trong cấu hình nguồn của Admin (chặn URL tùy ý & link thư mục Drive)
      const allowedIds = collectAllowedSpreadsheetIds(body.workspace);
      const rawSourceUrls = Array.isArray(body.sourceUrls)
        ? body.sourceUrls.slice(0, 6)
        : [
            { url: getConfiguredSourceUrlFromWorkspace(body.workspace, 'shared_fund'), sourceHint: 'shared_fund' as const },
            { url: getConfiguredSourceUrlFromWorkspace(body.workspace, 'accounting'), sourceHint: 'accounting' as const },
            { url: getConfiguredSourceUrlFromWorkspace(body.workspace, 'department'), sourceHint: 'contracts' as const },
          ];

      const filteredSources = rawSourceUrls.filter((item) => {
        const u = (item.url || '').trim();
        if (!u) return false;
        const v = validateGoogleSheetSourceUrl(u);
        if (v.kind !== 'valid' || !v.spreadsheetId) return false;
        return allowedIds.size === 0 || allowedIds.has(v.spreadsheetId);
      });

      const effectiveEntities =
        body.workspace.entities.length > 0
          ? body.workspace.entities
          : OFFICIAL_LIVE_KNA_ENTITIES.map((e) => ({ ...e }));

      const result = await fetchCfoExtensionsFromGoogleSheets({
        sourceUrls: filteredSources,
        accessToken,
        entities: effectiveEntities,
      });

      return jsonOk(
        { bundle: result.bundle, warnings: result.warnings },
        requestId,
        { bundle: result.bundle, warnings: result.warnings },
      );
    }

    // ------------------------------------------------------------------------
    // 9. POST /api/financial-overview/read-sources
    // ------------------------------------------------------------------------
    if (pathname === '/api/financial-overview/read-sources') {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const authCheck = await requireVerifiedFirebaseToken(request, requestId, verifyImpl);
      if (!authCheck.ok) return authCheck.response;

      const parsed = await readJsonBody<{
        sources?: {
          contractsFileUrl?: string;
          accountingFileUrl?: string;
          sharedFundFileUrl?: string;
        };
        workspace?: WorkspaceConfig;
        memberScope?: WorkspaceMemberRecord | null;
      }>(request);

      const body = parsed.ok ? parsed.body : null;
      if (!body || !body.workspace || !Array.isArray(body.workspace.entities)) {
        return jsonError(400, 'INVALID_PAYLOAD', 'Thiếu thông tin workspace hoặc danh mục pháp nhân KNA.', requestId);
      }

      const scopeCheck = validateMemberFinancialScope(body.memberScope, authCheck.caller, requestId);
      if (!scopeCheck.ok) return scopeCheck.response;

      const accessToken = await resolveGoogleSheetsAccessToken(request);
      if (!accessToken) {
        return jsonError(
          401,
          'GOOGLE_TOKEN_REQUIRED',
          'Chưa có Google Access Token hoặc Service Account hợp lệ để đọc 3 file Google Sheets nguồn.',
          requestId,
        );
      }

      const allowedIds = collectAllowedSpreadsheetIds(body.workspace);
      const resolveSafeSourceUrl = (
        candidate: string | undefined,
        fallbackKey: DataSourceKey,
      ): string | undefined => {
        const picked = (candidate ?? getConfiguredSourceUrlFromWorkspace(body.workspace!, fallbackKey)).trim();
        if (!picked) return undefined;
        const v = validateGoogleSheetSourceUrl(picked);
        if (v.kind !== 'valid' || !v.spreadsheetId) return undefined;
        if (allowedIds.size > 0 && !allowedIds.has(v.spreadsheetId)) return undefined;
        return picked;
      };

      const effectiveEntities =
        body.workspace.entities.length > 0
          ? body.workspace.entities
          : OFFICIAL_LIVE_KNA_ENTITIES.map((e) => ({ ...e }));

      const rawBundle = await fetchNineTabFinancialOverviewReadOnly({
        sources: {
          contractsFileUrl: resolveSafeSourceUrl(body.sources?.contractsFileUrl, 'department'),
          accountingFileUrl: resolveSafeSourceUrl(body.sources?.accountingFileUrl, 'accounting'),
          sharedFundFileUrl: resolveSafeSourceUrl(body.sources?.sharedFundFileUrl, 'shared_fund'),
        },
        accessToken,
        entities: effectiveEntities,
      });

      const bundle = body.memberScope
        ? filterNineTabBundleByMemberScope(rawBundle, body.memberScope)
        : rawBundle;

      return jsonOk({ bundle }, requestId, { bundle });
    }

    // ------------------------------------------------------------------------
    // 10. POST /api/quick-entry/parse
    // ------------------------------------------------------------------------
    if (pathname === '/api/quick-entry/parse') {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const parsed = await readJsonBody<{
        message?: string;
        currentDraft?: QuickEntryDraft | null;
        preferredMode?: QuickEntryMode;
        entities?: WorkspaceConfig['entities'];
        referenceDateISO?: string;
        recentVendors?: string[];
        recentCategories?: string[];
      }>(request);

      const body = parsed.ok ? parsed.body : null;
      if (
        !body ||
        typeof body.message !== 'string' ||
        !body.message.trim() ||
        body.message.trim().length > 1000 ||
        !Array.isArray(body.entities) ||
        typeof body.referenceDateISO !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(body.referenceDateISO)
      ) {
        return jsonError(
          400,
          'INVALID_QUICK_ENTRY_PAYLOAD',
          'Tin nhắn hoặc ngữ cảnh phân tích nhập liệu nhanh không hợp lệ.',
          requestId,
        );
      }

      const preferredMode: QuickEntryMode =
        body.preferredMode === 'investment' ? 'investment' : 'expense';
      const result = await parseQuickEntryWithGeminiHybrid({
        message: body.message.trim(),
        currentDraft: body.currentDraft ?? null,
        preferredMode,
        entities: body.entities,
        referenceDateISO: body.referenceDateISO,
        recentVendors: Array.isArray(body.recentVendors) ? body.recentVendors.slice(0, 20) : [],
        recentCategories: Array.isArray(body.recentCategories)
          ? body.recentCategories.slice(0, 20)
          : [],
      });

      return jsonOk({ result }, requestId, { result });
    }

    // ------------------------------------------------------------------------
    // 11. POST /api/reports/executive-narrative
    // ------------------------------------------------------------------------
    if (pathname === '/api/reports/executive-narrative') {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const parsed = await readJsonBody<Partial<ExecutiveNarrativeInput>>(request);
      const body = parsed.ok ? parsed.body : null;
      if (
        !body ||
        typeof body.periodLabel !== 'string' ||
        typeof body.scopeLabel !== 'string' ||
        typeof body.deterministicSummary !== 'string'
      ) {
        return jsonError(
          400,
          'INVALID_NARRATIVE_PAYLOAD',
          'Thiếu dữ liệu báo cáo quản trị hợp lệ để tổng hợp nhận xét điều hành.',
          requestId,
        );
      }

      const narrative = await generateExecutiveReportNarrative({
        periodLabel: body.periodLabel.slice(0, 60),
        comparisonLabel:
          typeof body.comparisonLabel === 'string' ? body.comparisonLabel.slice(0, 60) : '',
        scopeLabel: body.scopeLabel.slice(0, 120),
        periodCloseLabel:
          typeof body.periodCloseLabel === 'string' ? body.periodCloseLabel.slice(0, 120) : '',
        verificationLabel:
          typeof body.verificationLabel === 'string' ? body.verificationLabel.slice(0, 120) : '',
        actualInflow: typeof body.actualInflow === 'number' ? body.actualInflow : null,
        actualOutflow: typeof body.actualOutflow === 'number' ? body.actualOutflow : null,
        netCashflow: typeof body.netCashflow === 'number' ? body.netCashflow : null,
        inflowDeltaPct: typeof body.inflowDeltaPct === 'number' ? body.inflowDeltaPct : null,
        outflowDeltaPct: typeof body.outflowDeltaPct === 'number' ? body.outflowDeltaPct : null,
        bookCashBalance: typeof body.bookCashBalance === 'number' ? body.bookCashBalance : null,
        verifiedAvailableCash:
          typeof body.verifiedAvailableCash === 'number' ? body.verifiedAvailableCash : null,
        potentialInvestableCash:
          typeof body.potentialInvestableCash === 'number' ? body.potentialInvestableCash : null,
        idleCashEligible: Boolean(body.idleCashEligible),
        investmentCurrentValue:
          typeof body.investmentCurrentValue === 'number' ? body.investmentCurrentValue : 0,
        investmentWeightedYieldPct:
          typeof body.investmentWeightedYieldPct === 'number'
            ? body.investmentWeightedYieldPct
            : null,
        totalExpenseIncurred:
          typeof body.totalExpenseIncurred === 'number' ? body.totalExpenseIncurred : 0,
        totalExpenseActualPaid:
          typeof body.totalExpenseActualPaid === 'number' ? body.totalExpenseActualPaid : 0,
        unplannedExpenseAmount:
          typeof body.unplannedExpenseAmount === 'number' ? body.unplannedExpenseAmount : 0,
        unplannedExpenseCount:
          typeof body.unplannedExpenseCount === 'number' ? body.unplannedExpenseCount : 0,
        arTotalRemaining: typeof body.arTotalRemaining === 'number' ? body.arTotalRemaining : 0,
        arOverdueAmount: typeof body.arOverdueAmount === 'number' ? body.arOverdueAmount : 0,
        apTotalRemaining: typeof body.apTotalRemaining === 'number' ? body.apTotalRemaining : 0,
        topCategories: Array.isArray(body.topCategories) ? body.topCategories.slice(0, 8) : [],
        riskAlerts: Array.isArray(body.riskAlerts) ? body.riskAlerts.slice(0, 8) : [],
        deterministicSummary: body.deterministicSummary.slice(0, 1500),
        deterministicRecommendations: Array.isArray(body.deterministicRecommendations)
          ? body.deterministicRecommendations.slice(0, 8)
          : [],
      });

      return jsonOk({ narrative }, requestId, { narrative });
    }

    // ------------------------------------------------------------------------
    // 12. POST /api/iam/session-verify
    // ------------------------------------------------------------------------
    if (pathname === '/api/iam/session-verify') {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const authCheck = await requireVerifiedFirebaseToken(request, requestId, verifyImpl);
      if (!authCheck.ok) return authCheck.response;
      return jsonOk({ caller: authCheck.caller }, requestId, { caller: authCheck.caller });
    }

    // ------------------------------------------------------------------------
    // 13. POST /api/iam/invitations/create
    // ------------------------------------------------------------------------
    if (pathname === '/api/iam/invitations/create') {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const parsed = await readJsonBody<{
        actor?: WorkspaceMemberRecord;
        allMembers?: WorkspaceMemberRecord[];
        email?: string;
        fullName?: string;
        title?: string;
        department?: string;
        roles?: IamRoleId[];
        entityScopes?: string[];
        allEntitiesAllowed?: boolean;
        allowedModules?: IamModuleId[];
        canExportData?: boolean;
        ttlHours?: number;
        accessExpiresAt?: string | null;
        notes?: string;
        originUrl?: string;
      }>(request);
      const body = parsed.ok ? parsed.body : null;
      if (
        !body?.actor ||
        !Array.isArray(body.allMembers) ||
        !body.email ||
        !body.fullName ||
        !Array.isArray(body.roles) ||
        body.roles.length === 0
      ) {
        return jsonError(400, 'INVALID_INVITATION_PAYLOAD', 'Thiếu thông tin bắt buộc để tạo lời mời thành viên.', requestId);
      }

      const guard = validateMemberGovernanceAction({
        actor: body.actor,
        target: null,
        action: 'invite',
        nextRoles: body.roles,
        allMembers: body.allMembers,
      });
      if (!guard.ok) {
        return jsonError(403, guard.code || 'FORBIDDEN_INVITE', guard.message || 'Không có quyền mời thành viên.', requestId);
      }

      const rawToken = generateServerInvitationToken();
      const tokenHash = hashInvitationToken(rawToken);
      const ttlHours =
        typeof body.ttlHours === 'number' && body.ttlHours >= 1 && body.ttlHours <= 720
          ? Math.round(body.ttlHours)
          : DEFAULT_INVITATION_TTL_HOURS;
      const now = new Date();
      const expiresAt = new Date(now.getTime() + ttlHours * 3600 * 1000).toISOString();
      const baseOrigin =
        typeof body.originUrl === 'string' && /^https?:\/\//i.test(body.originUrl)
          ? body.originUrl.replace(/\/+$/, '')
          : PRODUCTION_DOMAIN_URL;

      const invitation: MemberInvitationRecord = {
        id: `inv_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        workspaceId: body.actor.workspaceId || 'kna-main',
        email: body.email.trim().toLowerCase(),
        fullName: body.fullName.trim().slice(0, 120),
        title: body.title?.trim().slice(0, 100),
        department: body.department?.trim().slice(0, 100),
        roles: body.roles,
        entityScopes: Array.isArray(body.entityScopes) ? body.entityScopes.slice(0, 20) : [],
        allEntitiesAllowed: Boolean(body.allEntitiesAllowed),
        allowedModules: Array.isArray(body.allowedModules) ? body.allowedModules.slice(0, 20) : [],
        canExportData: Boolean(body.canExportData),
        accessExpiresAt: body.accessExpiresAt ?? null,
        notes: body.notes?.trim().slice(0, 500),
        tokenHash,
        ttlHours,
        expiresAt,
        status: 'pending',
        emailDeliveryStatus: 'not_configured_copy_link',
        invitedByUid: body.actor.uid,
        invitedByEmail: body.actor.email,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      };
      const inviteLink = `${baseOrigin}/?invite=${encodeURIComponent(rawToken)}&inviteId=${encodeURIComponent(invitation.id)}`;
      return jsonOk({ invitation, inviteLink }, requestId, { invitation, inviteLink });
    }

    // ------------------------------------------------------------------------
    // 14. POST /api/iam/invitations/verify
    // ------------------------------------------------------------------------
    if (pathname === '/api/iam/invitations/verify') {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const parsed = await readJsonBody<{
        invitation?: MemberInvitationRecord;
        rawToken?: string;
        callerUid?: string;
        callerEmail?: string;
        emailVerified?: boolean;
      }>(request);
      const body = parsed.ok ? parsed.body : null;
      if (!body?.invitation || !body.rawToken || !body.callerUid || !body.callerEmail) {
        return jsonError(400, 'INVALID_VERIFY_PAYLOAD', 'Thiếu dữ liệu kiểm tra lời mời.', requestId);
      }
      const result = validateInvitationAcceptance({
        invitation: body.invitation,
        rawToken: body.rawToken,
        callerUid: body.callerUid,
        callerEmail: body.callerEmail,
        emailVerified: Boolean(body.emailVerified),
      });
      if (!result.ok) {
        return jsonError(403, result.code || 'INVALID_INVITATION', result.message || 'Lời mời không hợp lệ.', requestId);
      }
      return jsonOk({ valid: true }, requestId);
    }

    // ------------------------------------------------------------------------
    // 15. POST /api/iam/access-requests/validate
    // ------------------------------------------------------------------------
    if (pathname === '/api/iam/access-requests/validate') {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const parsed = await readJsonBody<{
        requesterUid?: string;
        verifiedEmail?: string;
        emailVerified?: boolean;
        fullName?: string;
        department?: string;
        title?: string;
        requestedRole?: IamRoleId;
        reason?: string;
        existingRequests?: AccessRequestRecord[];
      }>(request);
      const body = parsed.ok ? parsed.body : null;
      if (!body?.requesterUid || !body.verifiedEmail || !body.requestedRole) {
        return jsonError(400, 'INVALID_ACCESS_REQUEST', 'Thiếu thông tin yêu cầu truy cập.', requestId);
      }
      const result = validateAccessRequestSubmission({
        requesterUid: body.requesterUid,
        verifiedEmail: body.verifiedEmail,
        emailVerified: Boolean(body.emailVerified),
        fullName: body.fullName || '',
        department: body.department || '',
        title: body.title || '',
        requestedRole: body.requestedRole,
        reason: body.reason || '',
        existingRequests: Array.isArray(body.existingRequests) ? body.existingRequests : [],
      });
      if (!result.ok) {
        return jsonError(400, result.code || 'ACCESS_REQUEST_INVALID', result.message || 'Yêu cầu truy cập chưa hợp lệ.', requestId);
      }
      return jsonOk({ valid: true }, requestId);
    }

    // ------------------------------------------------------------------------
    // 16. POST /api/iam/approvals/decide
    // ------------------------------------------------------------------------
    if (pathname === '/api/iam/approvals/decide') {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const parsed = await readJsonBody<{
        request?: ApprovalRequestRecord;
        actor?: WorkspaceMemberRecord;
        action?: 'APPROVE' | 'REJECT' | 'REQUEST_MORE_INFO' | 'CANCEL';
        reason?: string;
        expectedDecisionVersion?: number;
        policies?: ApprovalPolicyRecord[];
      }>(request);
      const body = parsed.ok ? parsed.body : null;
      if (
        !body?.request ||
        !body.actor ||
        !body.action ||
        typeof body.expectedDecisionVersion !== 'number' ||
        !Array.isArray(body.policies)
      ) {
        return jsonError(400, 'INVALID_APPROVAL_PAYLOAD', 'Thiếu tham số xử lý quyết định phê duyệt.', requestId);
      }

      const locked = tryAcquireApprovalDecisionLock(body.request.id, body.expectedDecisionVersion);
      if (!locked) {
        return jsonError(
          409,
          'CONFLICT_ALREADY_DECIDED',
          'Đang có thao tác phê duyệt đồng thời trên cùng đề xuất này. Vui lòng tải lại.',
          requestId,
        );
      }

      try {
        const outcome = processApprovalDecision({
          request: body.request,
          actor: body.actor,
          action: body.action,
          reason: body.reason,
          expectedDecisionVersion: body.expectedDecisionVersion,
          policies: body.policies,
        });
        if (!outcome.ok) {
          const statusCode =
            outcome.code === 'CONFLICT_ALREADY_DECIDED'
              ? 409
              : outcome.code === 'REASON_REQUIRED'
                ? 400
                : 403;
          return jsonError(statusCode, outcome.code || 'APPROVAL_DENIED', outcome.message || 'Không thể xử lý phê duyệt.', requestId);
        }
        return jsonOk(outcome as unknown as Record<string, unknown>, requestId, {
          ...outcome,
        });
      } finally {
        releaseApprovalDecisionLock(body.request.id, body.expectedDecisionVersion);
      }
    }

    // ------------------------------------------------------------------------
    // 17. POST /api/iam/approvals/revise
    // ------------------------------------------------------------------------
    if (pathname === '/api/iam/approvals/revise') {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const parsed = await readJsonBody<{
        request?: ApprovalRequestRecord;
        actorUid?: string;
        nextTitle?: string;
        nextContent?: string;
        nextAmount?: number | null;
        nextReason?: string;
        policies?: ApprovalPolicyRecord[];
      }>(request);
      const body = parsed.ok ? parsed.body : null;
      if (!body?.request || !body.actorUid || !Array.isArray(body.policies)) {
        return jsonError(400, 'INVALID_REVISE_PAYLOAD', 'Thiếu tham số chỉnh sửa đề xuất.', requestId);
      }
      const outcome = reviseApprovalRequestContent({
        request: body.request,
        actorUid: body.actorUid,
        nextTitle: body.nextTitle,
        nextContent: body.nextContent,
        nextAmount: body.nextAmount,
        nextReason: body.nextReason,
        policies: body.policies,
      });
      if (!outcome.ok) {
        return jsonError(403, outcome.code || 'REVISE_DENIED', outcome.message || 'Không có quyền chỉnh sửa đề xuất.', requestId);
      }
      return jsonOk(
        { updatedRequest: outcome.updatedRequest },
        requestId,
        { updatedRequest: outcome.updatedRequest },
      );
    }

    // ------------------------------------------------------------------------
    // 18. POST /api/projects/scoped-contracts & /api/projects/authorize-action
    // ------------------------------------------------------------------------
    if (pathname === '/api/projects/scoped-contracts') {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const parsed = await readJsonBody<{
        contracts?: ContractRecord[];
        member?: WorkspaceMemberRecord | null;
        projects?: ProjectRecord[];
        memberships?: ProjectMembership[];
      }>(request);
      const body = parsed.ok ? parsed.body : null;
      if (
        !body ||
        !Array.isArray(body.contracts) ||
        !Array.isArray(body.projects) ||
        !Array.isArray(body.memberships)
      ) {
        return jsonError(400, 'INVALID_PROJECT_PAYLOAD', 'Thiếu dữ liệu danh mục hợp đồng hoặc phạm vi thành viên.', requestId);
      }
      const contracts = buildServerScopedContractsForMember({
        contracts: body.contracts,
        member: body.member,
        projects: body.projects,
        memberships: body.memberships,
      });
      return jsonOk({ contracts }, requestId, { contracts });
    }

    if (pathname === '/api/projects/authorize-action') {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const parsed = await readJsonBody<{
        action?: ProjectServerAction;
        actor?: WorkspaceMemberRecord | null;
        project?: ProjectRecord | null;
        memberships?: ProjectMembership[];
        task?: ProjectTask | null;
        nextTaskStatus?: ProjectTaskStatus;
      }>(request);
      const body = parsed.ok ? parsed.body : null;
      if (!body?.action || !Array.isArray(body.memberships)) {
        return jsonError(400, 'INVALID_PROJECT_AUTH_PAYLOAD', 'Thiếu tham số kiểm định quyền dự án.', requestId);
      }
      const result = authorizeProjectActionServer({
        action: body.action,
        actor: body.actor,
        project: body.project,
        memberships: body.memberships,
        task: body.task,
        nextTaskStatus: body.nextTaskStatus,
      });
      if (!result.ok) {
        return jsonError(403, result.code || 'PROJECT_ACTION_DENIED', result.message || 'Không có quyền thực hiện thao tác dự án.', requestId);
      }
      return jsonOk({ authorized: true }, requestId);
    }

    // ------------------------------------------------------------------------
    // 19. POST /api/sheets/write/* (Quỹ chung & Đầu tư tài chính)
    // ------------------------------------------------------------------------
    const writeRoutes: Record<
      string,
      (args: {
        actor: WorkspaceMemberRecord;
        workspace: WorkspaceConfig;
        mode: 'demo' | 'live';
        payload: unknown;
        accessToken?: string;
      }) => Promise<{ ok: boolean; code?: string; status: string; message: string }>
    > = {
      '/api/sheets/write/common-fund': (args) =>
        executeCommonFundSheetWrite({
          ...args,
          payload: args.payload as CommonFundSheetWritePayload,
        }),
      '/api/sheets/write/investment': (args) =>
        executeInvestmentSheetWrite({
          ...args,
          payload: args.payload as InvestmentSheetWritePayload,
        }),
      '/api/sheets/write/stock-transaction': (args) =>
        executeStockTransactionSheetWrite({
          ...args,
          payload: args.payload as StockTransactionSheetPayload,
        }),
      '/api/sheets/write/term-deposit': (args) =>
        executeTermDepositSheetWrite({
          ...args,
          payload: args.payload as TermDepositSheetPayload,
        }),
      '/api/sheets/write/closing-price': (args) =>
        executeClosingPriceSheetWrite({
          ...args,
          payload: args.payload as StockClosingPriceSheetPayload,
        }),
      '/api/sheets/write/investment-account': (args) =>
        executeInvestmentAccountSheetWrite({
          ...args,
          payload: args.payload as InvestmentAccountSheetPayload,
        }),
    };

    if (pathname in writeRoutes) {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const parsed = await readJsonBody<{
        mode?: 'demo' | 'live';
        actor?: WorkspaceMemberRecord;
        workspace?: WorkspaceConfig;
        payload?: unknown;
      }>(request);
      const body = parsed.ok ? parsed.body : null;
      if (!body?.actor || !body?.workspace || !body?.payload) {
        return jsonError(
          400,
          'INVALID_WRITE_PAYLOAD',
          'Thiếu thông tin người thực hiện, cấu hình workspace hoặc dữ liệu ghi Google Sheets.',
          requestId,
        );
      }

      const mode = body.mode === 'live' ? 'live' : 'demo';
      if (mode === 'live') {
        const authCheck = await requireVerifiedFirebaseToken(request, requestId, verifyImpl);
        if (!authCheck.ok) return authCheck.response;
        if (
          authCheck.caller.uid !== body.actor.uid &&
          authCheck.caller.email !== body.actor.email.trim().toLowerCase()
        ) {
          return jsonError(
            403,
            'ACTOR_TOKEN_MISMATCH',
            'Phiên đăng nhập không khớp với hồ sơ thành viên đang thực hiện ghi.',
            requestId,
          );
        }
      }

      const sheetsAccessToken = (request.headers.get('x-google-sheets-token') || '').trim() || undefined;
      const result = await writeRoutes[pathname]({
        actor: body.actor,
        workspace: body.workspace,
        mode,
        payload: body.payload,
        accessToken: sheetsAccessToken,
      });

      const httpStatus = result.ok
        ? 200
        : result.code === 'FORBIDDEN_COMMON_FUND_WRITE' ||
            result.code === 'FORBIDDEN_INVESTMENT_WRITE' ||
            result.code === 'TAB_LOCKED' ||
            result.code === 'ENTITY_OUT_OF_SCOPE' ||
            result.code === 'ACTOR_INACTIVE'
          ? 403
          : result.code === 'PERIOD_LOCKED' || result.code === 'RETRY_LOCKED_NEEDS_RECONCILIATION'
            ? 409
            : 400;

      if (!result.ok) {
        return jsonError(
          httpStatus,
          result.code || 'SHEET_WRITE_FAILED',
          result.message,
          requestId,
          { ...result },
        );
      }
      return jsonOk(result as unknown as Record<string, unknown>, requestId, { ...result });
    }

    // ------------------------------------------------------------------------
    // 20. GET /api/sheets/write/status/:idempotencyKey
    // ------------------------------------------------------------------------
    if (pathname.startsWith('/api/sheets/write/status/')) {
      if (method !== 'GET') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ GET.', requestId);
      }
      const key = decodeURIComponent(pathname.slice('/api/sheets/write/status/'.length)).trim();
      if (!key) {
        return jsonError(400, 'MISSING_IDEMPOTENCY_KEY', 'Thiếu idempotencyKey.', requestId);
      }
      const found = getSheetWriteStatusByIdempotencyKey(key);
      if (!found) {
        return jsonError(404, 'WRITE_STATUS_NOT_FOUND', 'Không tìm thấy trạng thái ghi cho khóa này.', requestId);
      }
      return jsonOk({ result: found }, requestId, { result: found });
    }

    // ------------------------------------------------------------------------
    // 21. POST /api/common-fund/parse-chat
    // ------------------------------------------------------------------------
    if (pathname === '/api/common-fund/parse-chat') {
      if (method !== 'POST') {
        return jsonError(405, 'METHOD_NOT_ALLOWED', 'Chỉ hỗ trợ POST.', requestId);
      }
      const parsed = await readJsonBody<{
        message?: string;
        imageBase64?: string | null;
        imageMimeType?: string | null;
        currentDraft?: CommonFundChatDraft | null;
        entities?: WorkspaceConfig['entities'];
        referenceDateISO?: string;
        defaultEntityId?: string;
        actorName?: string;
        currentFundBalanceVnd?: number | null;
      }>(request);
      const body = parsed.ok ? parsed.body : null;
      const message = typeof body?.message === 'string' ? body.message.trim() : '';
      const hasImage = typeof body?.imageBase64 === 'string' && body.imageBase64.trim().length > 20;

      if (!message && !hasImage) {
        return jsonError(
          400,
          'EMPTY_CHAT_INPUT',
          'Vui lòng nhập nội dung chat hoặc đính kèm ảnh hóa đơn để phân tích.',
          requestId,
        );
      }
      if (message.length > 2000) {
        return jsonError(400, 'MESSAGE_TOO_LONG', 'Nội dung tin nhắn quá dài (tối đa 2.000 ký tự).', requestId);
      }
      if (hasImage && body!.imageBase64!.length > 6 * 1024 * 1024) {
        return jsonError(
          400,
          'IMAGE_TOO_LARGE',
          'Ảnh hóa đơn vượt quá dung lượng cho phép (tối đa ~4MB).',
          requestId,
        );
      }

      const entities = Array.isArray(body?.entities) ? body!.entities : [];
      const referenceDateISO =
        typeof body?.referenceDateISO === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.referenceDateISO)
          ? body.referenceDateISO
          : new Date().toISOString().slice(0, 10);
      const defaultEntityId =
        typeof body?.defaultEntityId === 'string' && body.defaultEntityId.trim()
          ? body.defaultEntityId.trim()
          : entities[0]?.id || 'KNA-HOLDINGS';

      const result = await parseCommonFundChatWithGeminiHybrid({
        message: message || 'Trích xuất thông tin khoản chi từ ảnh hóa đơn đính kèm',
        imageBase64: hasImage ? body!.imageBase64 : null,
        imageMimeType: hasImage ? body!.imageMimeType ?? 'image/jpeg' : null,
        currentDraft: body?.currentDraft ?? null,
        entities,
        referenceDateISO,
        defaultEntityId,
        actorName: typeof body?.actorName === 'string' ? body.actorName.trim().slice(0, 100) : undefined,
        currentFundBalanceVnd:
          typeof body?.currentFundBalanceVnd === 'number' && Number.isFinite(body.currentFundBalanceVnd)
            ? body.currentFundBalanceVnd
            : null,
      });

      return jsonOk({ result }, requestId, { result });
    }

    // ------------------------------------------------------------------------
    // Unknown /api/* route — TUYỆT ĐỐI trả JSON 404, KHÔNG fallback index.html
    // ------------------------------------------------------------------------
    return jsonError(
      404,
      'API_ROUTE_NOT_FOUND',
      `Không tìm thấy endpoint API "${pathname}".`,
      requestId,
    );
  } catch (err) {
    if (err instanceof SyncHttpError) {
      return jsonError(
        err.status,
        err.code || 'SYNC_ERROR',
        err.message,
        requestId,
        { stage: err.stage || 'unknown' },
      );
    }
    const message =
      err instanceof Error ? err.message : 'Lỗi máy chủ không xác định khi xử lý yêu cầu API.';
    return jsonError(500, 'INTERNAL_SERVER_ERROR', message, requestId);
  }
}

export const REGISTERED_API_ENDPOINTS = Object.freeze([
  { method: 'GET', path: '/api/health', auth: 'Public (minimal status only)' },
  { method: 'GET', path: '/api/sync/capabilities', auth: 'Public (capability flags only, no secrets)' },
  { method: 'POST', path: '/api/sources/inspect', auth: 'Firebase ID Token + RBAC + Source Allowlist (READ-ONLY)' },
  { method: 'POST', path: '/api/sources/sync', auth: 'Firebase ID Token + RBAC + Source Allowlist' },
  { method: 'POST', path: '/api/sync/prepare', auth: 'Firebase ID Token + RBAC + Source Allowlist (Legacy)' },
  { method: 'POST', path: '/api/sync/scheduler', auth: 'X-Sync-Scheduler-Secret' },
  { method: 'POST', path: '/api/sync/cfo-extensions', auth: 'Firebase ID Token + RBAC + Source Allowlist' },
  { method: 'POST', path: '/api/financial-overview/read-sources', auth: 'Firebase ID Token + RBAC + Source Allowlist' },
  { method: 'POST', path: '/api/reports/aggregate', auth: 'Member scope RBAC' },
  { method: 'POST', path: '/api/reports/executive-narrative', auth: 'Server-side Gemini AI' },
  { method: 'POST', path: '/api/quick-entry/parse', auth: 'Server-side Gemini AI' },
  { method: 'POST', path: '/api/common-fund/parse-chat', auth: 'Server-side Gemini AI' },
  { method: 'POST', path: '/api/iam/session-verify', auth: 'Firebase ID Token (RS256)' },
  { method: 'POST', path: '/api/iam/invitations/create', auth: 'IAM Governance Guard' },
  { method: 'POST', path: '/api/iam/invitations/verify', auth: 'SHA-256 Token Verification' },
  { method: 'POST', path: '/api/iam/access-requests/validate', auth: 'Verified Email + Role Guard' },
  { method: 'POST', path: '/api/iam/approvals/decide', auth: 'IAM Approval Policy + Lock' },
  { method: 'POST', path: '/api/iam/approvals/revise', auth: 'Actor Ownership Guard' },
  { method: 'POST', path: '/api/projects/scoped-contracts', auth: 'Server Redaction + RBAC' },
  { method: 'POST', path: '/api/projects/authorize-action', auth: 'Project Role Guard' },
  { method: 'POST', path: '/api/sheets/write/common-fund', auth: 'Firebase ID Token (Live) + Write RBAC + Idempotency' },
  { method: 'POST', path: '/api/sheets/write/investment', auth: 'Firebase ID Token (Live) + Write RBAC + Idempotency' },
  { method: 'POST', path: '/api/sheets/write/stock-transaction', auth: 'Firebase ID Token (Live) + Write RBAC + Idempotency' },
  { method: 'POST', path: '/api/sheets/write/term-deposit', auth: 'Firebase ID Token (Live) + Write RBAC + Idempotency' },
  { method: 'POST', path: '/api/sheets/write/closing-price', auth: 'Firebase ID Token (Live) + Write RBAC + Idempotency' },
  { method: 'POST', path: '/api/sheets/write/investment-account', auth: 'Firebase ID Token (Live) + Write RBAC + Idempotency' },
  { method: 'GET', path: '/api/sheets/write/status/:idempotencyKey', auth: 'Idempotency Status Lookup' },
] as const);

export { DATA_SOURCE_ORDER };
