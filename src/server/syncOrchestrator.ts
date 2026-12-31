import crypto from 'node:crypto';
import { parseGoogleSheetUrl } from '../domain/engine.ts';
import { computeReportAggregateSnapshot } from '../domain/reportAggregation.ts';
import { computeSheetSyncPlan, type SheetSyncPlan } from '../domain/syncPlan.ts';
import { fetchWithRetryBackoff, SyncHttpError } from '../domain/syncReliability.ts';
import type {
  BankAccountRecord,
  ContractRecord,
  ExpenseRecord,
  InvestmentRecord,
  ReceiptAllocationRecord,
  ReportAggregateSnapshot,
  ServerMissingIntegration,
  ServerSyncCapabilities,
  SheetTabGidMap,
  SyncExecutionMode,
  TransactionRecord,
  WorkspaceConfig,
} from '../domain/types.ts';
import {
  fetchAndParseLiveGoogleSheet,
  type LiveSheetSyncPayload,
  type SheetTabSnapshots,
} from '../lib/googleSheetsSync.ts';

interface ServiceAccountCredentials {
  clientEmail: string;
  privateKey: string;
}

interface CachedAccessToken {
  accessToken: string;
  expiresAtMs: number;
}

interface InFlightSyncEntry {
  runId: string;
  startedAtMs: number;
  actorEmail: string;
}

const SINGLE_FLIGHT_TTL_MS = 120_000;
const inFlightBySpreadsheet = new Map<string, InFlightSyncEntry>();
let cachedServiceAccountToken: CachedAccessToken | null = null;

function readServiceAccountFromEnv(): ServiceAccountCredentials | null {
  const rawJson = (process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '').trim();
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as { client_email?: string; private_key?: string };
      if (parsed.client_email && parsed.private_key) {
        return {
          clientEmail: parsed.client_email.trim(),
          privateKey: parsed.private_key.replace(/\\n/g, '\n'),
        };
      }
    } catch {
      return null;
    }
  }
  const email = (process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '').trim();
  const key = (process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY || '').trim();
  if (email && key) {
    return {
      clientEmail: email,
      privateKey: key.replace(/\\n/g, '\n'),
    };
  }
  return null;
}

/**
 * Báo cáo trung thực tình trạng tích hợp máy chủ hiện tại (không bao giờ trả về bí mật hay giả lập thành công).
 */
export function getServerSyncCapabilities(): ServerSyncCapabilities {
  const sa = readServiceAccountFromEnv();
  const schedulerSecretConfigured = Boolean((process.env.SYNC_SCHEDULER_SECRET || '').trim());
  const schedulerSheetUrl = (process.env.SERVER_SYNC_SPREADSHEET_URL || '').trim();
  const schedulerSheetValid = Boolean(schedulerSheetUrl && parseGoogleSheetUrl(schedulerSheetUrl));
  const firestoreWriterConfigured = Boolean((process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim());

  const serverServiceAccountConfigured = Boolean(sa);
  const serverSchedulerConfigured = schedulerSecretConfigured && schedulerSheetValid;
  const activeExecutionMode: SyncExecutionMode =
    serverServiceAccountConfigured && serverSchedulerConfigured && firestoreWriterConfigured
      ? 'server_autonomous'
      : 'server_assisted_user_token';

  const missingIntegrations: ServerMissingIntegration[] = [];

  if (!serverServiceAccountConfigured) {
    missingIntegrations.push({
      key: 'google_service_account',
      label: 'Quyền đọc Google Sheets độc lập trên máy chủ (Service Account)',
      detail:
        'Chưa cấu hình Google Service Account phía máy chủ. Đầu mối máy chủ hiện dùng token Google phiên người dùng (truyền qua Authorization Bearer) để đọc Sheet.',
      envHint: 'GOOGLE_SERVICE_ACCOUNT_JSON (hoặc GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY)',
    });
  }

  if (!serverSchedulerConfigured) {
    missingIntegrations.push({
      key: 'server_scheduler',
      label: 'Bộ lập lịch đồng bộ định kỳ phía máy chủ (Cloud Scheduler)',
      detail:
        'Chưa cấu hình webhook lập lịch tự động phía máy chủ. Khi bật tự động đồng bộ, ứng dụng chỉ cập nhật định kỳ trong lúc có tab đang hoạt động.',
      envHint: 'SYNC_SCHEDULER_SECRET + SERVER_SYNC_SPREADSHEET_URL (gọi POST /api/sync/scheduler)',
    });
  }

  if (!firestoreWriterConfigured) {
    missingIntegrations.push({
      key: 'firestore_server_writer',
      label: 'Quyền ghi Firestore độc lập từ máy chủ nền',
      detail:
        'Môi trường AI Studio Starter hiện không cấp IAM ghi Firestore từ máy chủ nền. Đầu mối máy chủ đọc, kiểm tra dữ liệu & lập kế hoạch diff; phiên người dùng đã xác thực chốt giao dịch có khóa lease lên Firestore.',
      envHint: 'FIREBASE_SERVICE_ACCOUNT_JSON (khi triển khai Cloud Run / dự án GCP riêng)',
    });
  }

  const pollingDescription =
    activeExecutionMode === 'server_autonomous'
      ? 'Đầu mối máy chủ chạy tự động theo lịch đã cấu hình; trình duyệt chỉ nhận snapshot mới qua Firestore.'
      : 'Cập nhật định kỳ tạm thời khi ứng dụng đang hoạt động (trình duyệt kích hoạt đầu mối máy chủ bằng token phiên hiện tại, có giãn chu kỳ backoff và tự dừng khi lỗi quyền).';

  return {
    serverOrchestratorReady: true,
    serverServiceAccountConfigured,
    serverSchedulerConfigured,
    firestoreServerWriterConfigured: firestoreWriterConfigured,
    activeExecutionMode,
    missingIntegrations,
    pollingDescription,
    checkedAt: new Date().toISOString(),
  };
}

function base64UrlEncode(input: string | Buffer): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Tạo Google OAuth2 Access Token phía máy chủ bằng RS256 JWT khi đã gắn Service Account vào `process.env`.
 */
export async function mintServerServiceAccountAccessToken(): Promise<string | null> {
  const sa = readServiceAccountFromEnv();
  if (!sa) return null;

  const nowMs = Date.now();
  if (cachedServiceAccountToken && cachedServiceAccountToken.expiresAtMs - 120_000 > nowMs) {
    return cachedServiceAccountToken.accessToken;
  }

  const iat = Math.floor(nowMs / 1000);
  const exp = iat + 3600;
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: sa.clientEmail,
      scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
      aud: 'https://oauth2.googleapis.com/token',
      exp,
      iat,
    }),
  );
  const signingInput = `${header}.${claimSet}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(sa.privateKey));
  const assertion = `${signingInput}.${signature}`;

  const tokenRes = await fetchWithRetryBackoff('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });

  if (!tokenRes.ok) {
    throw new SyncHttpError(
      `Không thể lấy Google Access Token từ Service Account trên máy chủ (HTTP ${tokenRes.status}).`,
      tokenRes.status,
      'SERVICE_ACCOUNT_TOKEN_FAILED',
      'auth',
    );
  }

  const tokenJson = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
  if (!tokenJson.access_token) {
    throw new SyncHttpError(
      'Google OAuth không trả về access_token cho Service Account.',
      502,
      'SERVICE_ACCOUNT_TOKEN_EMPTY',
      'auth',
    );
  }

  cachedServiceAccountToken = {
    accessToken: tokenJson.access_token,
    expiresAtMs: nowMs + Math.max(300, Number(tokenJson.expires_in ?? 3600)) * 1000,
  };
  return cachedServiceAccountToken.accessToken;
}

/**
 * Xác thực khóa bí mật của Cloud Scheduler bằng so sánh thời gian hằng (constant-time).
 */
export function verifySchedulerSecret(providedSecret: string | undefined): boolean {
  const expected = (process.env.SYNC_SCHEDULER_SECRET || '').trim();
  if (!expected || !providedSecret) return false;
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(providedSecret.trim(), 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Khóa chống chạy trùng single-flight trên đầu mối máy chủ theo spreadsheetId.
 */
export function acquireServerSingleFlight(
  spreadsheetId: string,
  actorEmail: string,
  nowMs = Date.now(),
): { ok: true; runId: string } | { ok: false; activeActor: string; remainingSec: number } {
  const existing = inFlightBySpreadsheet.get(spreadsheetId);
  if (existing && nowMs - existing.startedAtMs < SINGLE_FLIGHT_TTL_MS) {
    const remainingSec = Math.max(
      1,
      Math.ceil((SINGLE_FLIGHT_TTL_MS - (nowMs - existing.startedAtMs)) / 1000),
    );
    return {
      ok: false,
      activeActor: existing.actorEmail,
      remainingSec,
    };
  }
  const runId = `srv-${crypto.randomUUID().slice(0, 12)}`;
  inFlightBySpreadsheet.set(spreadsheetId, {
    runId,
    startedAtMs: nowMs,
    actorEmail,
  });
  return { ok: true, runId };
}

export function releaseServerSingleFlight(spreadsheetId: string, runId: string): void {
  const existing = inFlightBySpreadsheet.get(spreadsheetId);
  if (existing && existing.runId === runId) {
    inFlightBySpreadsheet.delete(spreadsheetId);
  }
}

export interface SerializedLiveSheetPayload extends Omit<LiveSheetSyncPayload, 'quarantinedDocIds'> {
  quarantinedDocIds: {
    contracts: string[];
    expenses: string[];
    transactions: string[];
    receiptAllocations: string[];
    investments: string[];
  };
}

export interface ServerPreparedSyncResponse {
  executionMode: SyncExecutionMode;
  credentialSource: 'server_service_account' | 'user_bearer_token';
  spreadsheetId: string;
  spreadsheetTitle: string;
  targetVersion: number;
  resolvedTabGids: SheetTabGidMap;
  parsed: SerializedLiveSheetPayload;
  syncPlan: SheetSyncPlan | null;
  projectedAggregate: ReportAggregateSnapshot | null;
  snapshotPublishable: boolean;
  unpublishedReason?: string;
}

export async function runServerSyncPreparation(params: {
  sheetUrl: string;
  userBearerToken?: string;
  actorEmail: string;
  syncBatchId: string;
  targetVersion: number;
  workspace: WorkspaceConfig;
  referenceDateISO: string;
  existingContracts: ContractRecord[];
  existingExpenses: ExpenseRecord[];
  existingTransactions: TransactionRecord[];
  existingReceiptAllocations: ReceiptAllocationRecord[];
  existingInvestments: InvestmentRecord[];
  existingBankAccounts: BankAccountRecord[];
  allBeforeFirestoreComplete: boolean;
  incompleteFirestoreLabels?: string[];
}): Promise<ServerPreparedSyncResponse> {
  const parsedUrl = parseGoogleSheetUrl(params.sheetUrl);
  if (!parsedUrl) {
    throw new SyncHttpError(
      'Đường dẫn Google Sheet không hợp lệ. Chỉ chấp nhận URL thuộc https://docs.google.com/spreadsheets/d/...',
      400,
      'INVALID_SHEET_URL',
      'validate_structure',
    );
  }

  // Ưu tiên token Service Account phía máy chủ nếu đã cấu hình; ngược lại dùng token OAuth của người dùng (Bearer)
  let accessToken: string | null = await mintServerServiceAccountAccessToken();
  let credentialSource: 'server_service_account' | 'user_bearer_token' = 'server_service_account';
  if (!accessToken) {
    if (!params.userBearerToken || params.userBearerToken.trim().length < 10) {
      throw new SyncHttpError(
        'Máy chủ chưa gắn Service Account và phiên gọi chưa cung cấp token Google Sheets hợp lệ.',
        401,
        'AUTH_REQUIRED',
        'auth',
      );
    }
    accessToken = params.userBearerToken.trim();
    credentialSource = 'user_bearer_token';
  }

  const lock = acquireServerSingleFlight(parsedUrl.spreadsheetId, params.actorEmail);
  if (!lock.ok) {
    throw new SyncHttpError(
      `Đầu mối đồng bộ máy chủ đang xử lý bảng tính này (${lock.activeActor}, tối đa còn ${lock.remainingSec}s). Đã chặn chạy trùng.`,
      409,
      'SYNC_IN_PROGRESS',
      'lease',
    );
  }

  try {
    const parsed = await fetchAndParseLiveGoogleSheet({
      sheetUrl: params.sheetUrl,
      accessToken,
      entities: params.workspace.entities,
      bankAccounts: params.existingBankAccounts,
      tabMapping: params.workspace.sheetTabNames,
      defaultOpeningDate: params.workspace.openingBalanceDate,
      recurringDateConvention: params.workspace.recurringDateConvention,
      syncVersion: params.targetVersion,
    });

    const serializedParsed: SerializedLiveSheetPayload = {
      ...parsed,
      quarantinedDocIds: {
        contracts: Array.from(parsed.quarantinedDocIds.contracts),
        expenses: Array.from(parsed.quarantinedDocIds.expenses),
        transactions: Array.from(parsed.quarantinedDocIds.transactions),
        receiptAllocations: Array.from(parsed.quarantinedDocIds.receiptAllocations),
        investments: Array.from(parsed.quarantinedDocIds.investments),
      },
    };

    const snapshotPublishable = parsed.allRequiredTabsValid && params.allBeforeFirestoreComplete;

    let unpublishedReason: string | undefined;
    let syncPlan: SheetSyncPlan | null = null;
    let projectedAggregate: ReportAggregateSnapshot | null = null;

    if (!snapshotPublishable) {
      const reasons: string[] = [];
      if (parsed.missingTabKeys.length > 0) {
        reasons.push(`thiếu ${parsed.missingTabKeys.length} tab bắt buộc`);
      }
      if (parsed.invalidStructureTabKeys.length > 0) {
        reasons.push(`sai cấu trúc cột ở ${parsed.invalidStructureTabKeys.length} tab`);
      }
      const truncatedTabsCount = parsed.tabReports.filter((r) => r.truncated).length;
      if (truncatedTabsCount > 0) {
        reasons.push(`bị cắt vùng đọc ở ${truncatedTabsCount} tab`);
      }
      const writeBackFailedCount = parsed.tabReports.filter(
        (r) => r.exists && r.headerFound && r.structureValid && !r.writeBackOk,
      ).length;
      if (writeBackFailedCount > 0) {
        reasons.push(`ghi ngược KNA_ROW_ID thất bại ở ${writeBackFailedCount} tab`);
      }
      if (!params.allBeforeFirestoreComplete) {
        const labels = params.incompleteFirestoreLabels?.join(', ') || 'sổ cái Firestore';
        reasons.push(`chưa tải đủ dữ liệu nền từ Firestore (${labels})`);
      }
      unpublishedReason =
        reasons.length > 0
          ? `Bản đồng bộ mới chưa đạt điều kiện đầy đủ (${reasons.join('; ')}).`
          : 'Bản đồng bộ mới chưa đạt điều kiện đầy đủ để công bố.';
    } else {
      const safeTabSnapshots: SheetTabSnapshots = {
        contracts: { ...parsed.tabSnapshots.contracts, complete: true },
        receipts: { ...parsed.tabSnapshots.receipts, complete: true },
        expenses: { ...parsed.tabSnapshots.expenses, complete: true },
        transactions: { ...parsed.tabSnapshots.transactions, complete: true },
        investments: { ...parsed.tabSnapshots.investments, complete: true },
      };

      syncPlan = computeSheetSyncPlan({
        sourceSpreadsheetId: parsed.spreadsheetId,
        syncBatchId: params.syncBatchId,
        syncVersion: params.targetVersion,
        tabSnapshots: safeTabSnapshots,
        closedThroughDate: params.workspace.closedThroughDate || '',
        incomingContracts: parsed.contracts,
        existingContracts: params.existingContracts,
        incomingExpenses: parsed.expenses,
        existingExpenses: params.existingExpenses,
        incomingTransactions: parsed.transactions,
        existingTransactions: params.existingTransactions,
        incomingReceiptAllocations: parsed.receiptAllocations,
        existingReceiptAllocations: params.existingReceiptAllocations,
        incomingInvestments: parsed.investments,
        existingInvestments: params.existingInvestments,
        discoveredBankAccounts: parsed.discoveredBankAccounts,
        existingBankAccounts: params.existingBankAccounts,
        quarantinedDocIds: parsed.quarantinedDocIds,
      });

      // Tính trước snapshot KPI tổng hợp hoàn chỉnh phía máy chủ để chốt công bố sau khi ghi thành công
      const applyPlanMap = <T extends { id: string }>(
        existing: T[],
        upserts: Array<{ record: T }>,
        deactivates: T[],
      ): T[] => {
        const map = new Map(existing.map((item) => [item.id, item]));
        for (const u of upserts) map.set(u.record.id, u.record);
        for (const d of deactivates) map.set(d.id, d);
        return Array.from(map.values());
      };

      const projectedBankAccounts = [...params.existingBankAccounts];
      for (const acc of syncPlan.bankAccountsToCreate) {
        if (!projectedBankAccounts.some((b) => b.id === acc.id)) {
          projectedBankAccounts.push(acc);
        }
      }

      projectedAggregate = computeReportAggregateSnapshot({
        workspace: { ...params.workspace, sheetSyncVersion: params.targetVersion },
        contracts: applyPlanMap(
          params.existingContracts,
          syncPlan.contractsToUpsert,
          syncPlan.contractsToDeactivate,
        ),
        expenses: applyPlanMap(
          params.existingExpenses,
          syncPlan.expensesToUpsert,
          syncPlan.expensesToDeactivate,
        ),
        bankAccounts: projectedBankAccounts,
        transactions: applyPlanMap(
          params.existingTransactions,
          syncPlan.transactionsToUpsert,
          syncPlan.transactionsToDeactivate,
        ),
        receiptAllocations: applyPlanMap(
          params.existingReceiptAllocations,
          syncPlan.receiptAllocationsToUpsert,
          syncPlan.receiptAllocationsToDeactivate,
        ),
        investments: applyPlanMap(
          params.existingInvestments,
          syncPlan.investmentsToUpsert,
          syncPlan.investmentsToDeactivate,
        ),
        referenceDateISO: params.referenceDateISO,
        syncVersion: params.targetVersion,
        computedBy: 'backend_api',
        sourceSpreadsheetTitle: parsed.spreadsheetTitle,
        tabReports: parsed.tabReports,
        validationIssues: parsed.validationIssues.slice(0, 200),
        unpublishedSync: undefined,
      });
    }

    const caps = getServerSyncCapabilities();
    return {
      executionMode: caps.activeExecutionMode,
      credentialSource,
      spreadsheetId: parsed.spreadsheetId,
      spreadsheetTitle: parsed.spreadsheetTitle,
      targetVersion: params.targetVersion,
      resolvedTabGids: parsed.resolvedTabGids,
      parsed: serializedParsed,
      syncPlan,
      projectedAggregate,
      snapshotPublishable,
      unpublishedReason,
    };
  } finally {
    releaseServerSingleFlight(parsedUrl.spreadsheetId, lock.runId);
  }
}
