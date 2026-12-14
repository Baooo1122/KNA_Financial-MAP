import type {
  ReportAggregateSnapshot,
  SyncCompletenessStatus,
  SyncFailureStage,
  SyncStateRecord,
  WorkspaceConfig,
} from './types.ts';

export const SYNC_LEASE_TTL_MS = 90_000;
export const SYNC_MIN_BASE_INTERVAL_SEC = 15;
export const SYNC_MAX_BASE_INTERVAL_SEC = 300;
export const SYNC_MAX_BACKOFF_MS = 15 * 60 * 1000; // 15 phút

export class SyncHttpError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly stage?: SyncFailureStage;

  constructor(message: string, status: number, code?: string, stage?: SyncFailureStage) {
    super(message);
    this.name = 'SyncHttpError';
    this.status = status;
    this.code = code;
    this.stage = stage;
  }
}

export interface ClassifiedSyncError {
  kind: 'auth' | 'transient' | 'conflict' | 'validation' | 'fatal';
  httpStatus?: number;
  retryable: boolean;
  shouldPausePolling: boolean;
  failedStage: SyncFailureStage;
  message: string;
}

export function classifySyncError(
  err: unknown,
  fallbackStage: SyncFailureStage = 'unknown',
): ClassifiedSyncError {
  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : 'Lỗi không xác định trong quá trình đồng bộ.';

  const httpStatus = err instanceof SyncHttpError ? err.status : undefined;
  const errCode = err instanceof SyncHttpError ? err.code : undefined;
  const errStage = err instanceof SyncHttpError && err.stage ? err.stage : fallbackStage;
  const lower = message.toLowerCase();

  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    errCode === 'AUTH_REQUIRED' ||
    errCode === 'SHEETS_TOKEN_EXPIRED' ||
    lower.includes('hết hạn') ||
    lower.includes('chưa được cấp quyền') ||
    lower.includes('permission-denied') ||
    lower.includes('permission_denied') ||
    lower.includes('unauthenticated') ||
    lower.includes('http 401') ||
    lower.includes('http 403')
  ) {
    return {
      kind: 'auth',
      httpStatus,
      retryable: false,
      shouldPausePolling: true,
      failedStage: 'auth',
      message,
    };
  }

  if (
    httpStatus === 409 ||
    errCode === 'SYNC_IN_PROGRESS' ||
    errCode === 'STALE_VERSION' ||
    lower.includes('đang chạy đồng bộ') ||
    lower.includes('phiên bản cũ') ||
    lower.includes('xung đột phiên bản')
  ) {
    return {
      kind: 'conflict',
      httpStatus,
      retryable: true,
      shouldPausePolling: false,
      failedStage: errCode === 'STALE_VERSION' ? 'version_conflict' : 'lease',
      message,
    };
  }

  if (
    httpStatus === 408 ||
    httpStatus === 429 ||
    (typeof httpStatus === 'number' && httpStatus >= 500) ||
    lower.includes('failed to fetch') ||
    lower.includes('network') ||
    lower.includes('timeout') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('rate limit') ||
    lower.includes('http 429') ||
    lower.includes('http 500') ||
    lower.includes('http 502') ||
    lower.includes('http 503') ||
    lower.includes('http 504')
  ) {
    return {
      kind: 'transient',
      httpStatus,
      retryable: true,
      shouldPausePolling: false,
      failedStage: errStage === 'unknown' ? 'fetch_sheet' : errStage,
      message,
    };
  }

  if (
    httpStatus === 400 ||
    httpStatus === 422 ||
    lower.includes('không hợp lệ') ||
    lower.includes('thiếu tab') ||
    lower.includes('sai cấu trúc')
  ) {
    return {
      kind: 'validation',
      httpStatus,
      retryable: false,
      shouldPausePolling: false,
      failedStage: 'validate_structure',
      message,
    };
  }

  return {
    kind: 'fatal',
    httpStatus,
    retryable: true,
    shouldPausePolling: false,
    failedStage: errStage,
    message,
  };
}

export interface BackoffScheduleDecision {
  shouldSchedule: boolean;
  delayMs: number;
  nextRetryAfterAt?: string;
  reason: string;
}

/**
 * Tính chu kỳ thử lại tiếp theo cho cơ chế cập nhật định kỳ:
 * - Tự động TẠM DỪNG khi gặp lỗi quyền / hết hạn token (`pausedDueToAuthError === true`).
 * - Khi có lỗi liên tiếp (`consecutiveFailures > 0`), tự giãn thời gian chờ theo cấp số nhân (2^n) tối đa 15 phút + jitter.
 */
export function computeNextSyncBackoff(params: {
  baseIntervalSec: number;
  consecutiveFailures: number;
  pausedDueToAuthError: boolean;
  nowMs?: number;
  jitterRatio?: number; // [0..1] để test tất định
}): BackoffScheduleDecision {
  const {
    baseIntervalSec,
    consecutiveFailures,
    pausedDueToAuthError,
    nowMs = Date.now(),
    jitterRatio = Math.random(),
  } = params;

  if (pausedDueToAuthError) {
    return {
      shouldSchedule: false,
      delayMs: 0,
      reason: 'Đã tạm dừng cập nhật định kỳ do lỗi quyền đọc Google Sheets hoặc hết hạn phiên.',
    };
  }

  const safeBaseSec = Math.max(
    SYNC_MIN_BASE_INTERVAL_SEC,
    Math.min(SYNC_MAX_BASE_INTERVAL_SEC, Math.floor(baseIntervalSec || 30)),
  );
  const baseMs = safeBaseSec * 1000;
  const failures = Math.max(0, Math.floor(consecutiveFailures || 0));

  if (failures === 0) {
    return {
      shouldSchedule: true,
      delayMs: baseMs,
      nextRetryAfterAt: new Date(nowMs + baseMs).toISOString(),
      reason: `Chu kỳ cập nhật định kỳ bình thường (${safeBaseSec}s).`,
    };
  }

  const exponent = Math.min(6, failures);
  const rawBackoffMs = Math.min(SYNC_MAX_BACKOFF_MS, baseMs * Math.pow(2, exponent));
  const clampedJitter = Math.max(0, Math.min(1, jitterRatio));
  const jitterMs = Math.round(rawBackoffMs * 0.15 * clampedJitter);
  const delayMs = Math.min(SYNC_MAX_BACKOFF_MS, rawBackoffMs + jitterMs);

  return {
    shouldSchedule: true,
    delayMs,
    nextRetryAfterAt: new Date(nowMs + delayMs).toISOString(),
    reason: `Đang giãn thời gian thử lại sau ${failures} lần lỗi liên tiếp (chờ ${Math.round(delayMs / 1000)}s).`,
  };
}

export type LeaseAcquisitionResult =
  | {
      ok: true;
      basePublishedVersion: number;
      targetVersion: number;
      leaseAcquiredAt: string;
      leaseExpiresAt: string;
    }
  | {
      ok: false;
      reason: 'already_running' | 'stale_version';
      message: string;
      serverPublishedVersion: number;
      activeBatchId?: string;
      leaseOwnerEmail?: string;
    };

/**
 * Luật kiểm tra chiếm khóa (lease) chống chạy trùng và chống ghi đè từ snapshot cũ:
 * 1. Nếu có lô khác đang giữ khóa chưa hết hạn -> từ chối chạy trùng.
 * 2. Nếu phiên bản đã công bố trên Firestore lớn hơn (hoặc khác) phiên bản mà phiên gọi đang xem -> từ chối ghi đè từ snapshot cũ.
 */
export function evaluateLeaseAcquisition(params: {
  current: SyncStateRecord | null | undefined;
  requesterLeaseId: string;
  expectedPublishedVersion: number;
  nowMs?: number;
  leaseTtlMs?: number;
}): LeaseAcquisitionResult {
  const {
    current,
    requesterLeaseId,
    expectedPublishedVersion,
    nowMs = Date.now(),
    leaseTtlMs = SYNC_LEASE_TTL_MS,
  } = params;

  const currentPublishedVersion = Math.max(0, Number(current?.publishedSyncVersion ?? 0));

  if (current && current.status === 'running' && current.leaseId && current.leaseId !== requesterLeaseId) {
    const expiresMs = current.leaseExpiresAt ? Date.parse(current.leaseExpiresAt) : 0;
    if (Number.isFinite(expiresMs) && expiresMs > nowMs) {
      const remainingSec = Math.max(1, Math.ceil((expiresMs - nowMs) / 1000));
      return {
        ok: false,
        reason: 'already_running',
        serverPublishedVersion: currentPublishedVersion,
        activeBatchId: current.inProgressBatchId,
        leaseOwnerEmail: current.leaseOwnerEmail,
        message: `Đang có phiên đồng bộ khác chạy (${current.leaseOwnerEmail || 'hệ thống'}, còn tối đa ${remainingSec}s khóa). Đã bỏ qua để chống chạy trùng.`,
      };
    }
  }

  if (expectedPublishedVersion !== currentPublishedVersion) {
    return {
      ok: false,
      reason: 'stale_version',
      serverPublishedVersion: currentPublishedVersion,
      message: `Xung đột phiên bản: phiên trình duyệt đang ở v${expectedPublishedVersion} trong khi hệ thống đã công bố v${currentPublishedVersion}. Đã chặn ghi đè từ snapshot cũ.`,
    };
  }

  return {
    ok: true,
    basePublishedVersion: currentPublishedVersion,
    targetVersion: currentPublishedVersion + 1,
    leaseAcquiredAt: new Date(nowMs).toISOString(),
    leaseExpiresAt: new Date(nowMs + leaseTtlMs).toISOString(),
  };
}

export type PublishCommitEvaluation =
  | {
      ok: true;
      nextPublishedVersion: number;
    }
  | {
      ok: false;
      reason: 'lease_lost' | 'incomplete_batch' | 'version_regression';
      message: string;
    };

/**
 * Luật công bố snapshot nguyên tử:
 * Tuyệt đối KHÔNG nâng `publishedSyncVersion` nếu mất khóa lease, thiếu tab/sai cấu trúc,
 * hoặc có lỗi ghi giữa lô (`writeErrorsCount > 0`).
 */
export function evaluatePublishCommit(params: {
  current: SyncStateRecord | null | undefined;
  leaseId: string;
  targetVersion: number;
  writeErrorsCount: number;
  allRequiredTabsValid: boolean;
}): PublishCommitEvaluation {
  const { current, leaseId, targetVersion, writeErrorsCount, allRequiredTabsValid } = params;
  const currentPublished = Math.max(0, Number(current?.publishedSyncVersion ?? 0));

  if (!current || current.leaseId !== leaseId) {
    return {
      ok: false,
      reason: 'lease_lost',
      message: 'Khóa đồng bộ (lease) đã hết hạn hoặc bị thay thế bởi phiên mới hơn; hủy công bố để tránh ghi đè.',
    };
  }

  if (targetVersion <= currentPublished) {
    return {
      ok: false,
      reason: 'version_regression',
      message: `Không thể công bố phiên bản v${targetVersion} nhỏ hơn hoặc bằng phiên bản hiện tại v${currentPublished}.`,
    };
  }

  if (!allRequiredTabsValid || writeErrorsCount > 0) {
    return {
      ok: false,
      reason: 'incomplete_batch',
      message: `Không công bố lô v${targetVersion} vì chưa hoàn chỉnh (đủ 5 tab: ${allRequiredTabsValid ? 'có' : 'không'}, lỗi ghi giữa lô: ${writeErrorsCount}). Giữ nguyên bản đã công bố v${currentPublished}.`,
    };
  }

  return {
    ok: true,
    nextPublishedVersion: targetVersion,
  };
}

/**
 * Gọi fetch với cơ chế retry + exponential backoff cho lỗi mạng / 429 / 5xx;
 * lập tức dừng KHÔNG thử lại khi gặp lỗi quyền 401 / 403.
 */
export async function fetchWithRetryBackoff(
  url: string,
  init: RequestInit,
  options?: {
    maxAttempts?: number;
    baseDelayMs?: number;
    fetchImpl?: typeof fetch;
    sleepImpl?: (ms: number) => Promise<void>;
  },
): Promise<Response> {
  const maxAttempts = Math.max(1, Math.min(5, options?.maxAttempts ?? 3));
  const baseDelayMs = Math.max(50, options?.baseDelayMs ?? 350);
  const fetchFn = options?.fetchImpl ?? fetch;
  const sleepFn =
    options?.sleepImpl ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await fetchFn(url, init);
      if (response.ok) return response;

      // 401/403 hoặc 400/404 không được retry
      if (response.status === 401 || response.status === 403) {
        return response;
      }
      const isRetryableStatus = response.status === 429 || response.status >= 500;
      if (!isRetryableStatus || attempt === maxAttempts) {
        return response;
      }

      const retryAfterHeader = response.headers?.get?.('Retry-After');
      const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
      const delayMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(10_000, retryAfterSec * 1000)
          : Math.min(5_000, baseDelayMs * Math.pow(2, attempt - 1));
      await sleepFn(delayMs);
    } catch (err) {
      lastError = err;
      if (attempt === maxAttempts) {
        throw err;
      }
      const delayMs = Math.min(5_000, baseDelayMs * Math.pow(2, attempt - 1));
      await sleepFn(delayMs);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Lỗi kết nối mạng khi gọi API đồng bộ.');
}

export interface FourSyncIndicators {
  lastAttemptAt: string | null;
  lastAttemptStatus: NonNullable<SyncStateRecord['lastAttemptStatus']> | 'running' | 'never';
  lastAttemptLabel: string;
  lastSuccessAt: string | null;
  publishedVersion: number;
  completenessStatus: SyncCompletenessStatus;
  completenessLabel: string;
  isRunning: boolean;
  pausedDueToAuthError: boolean;
  consecutiveFailures: number;
  nextRetryAfterAt: string | null;
  summaryText: string;
}

/**
 * Tổng hợp chuẩn 4 chỉ số hiển thị đồng bộ tách biệt:
 * 1) Lần thử đồng bộ gần nhất
 * 2) Lần đồng bộ thành công gần nhất
 * 3) Phiên bản dữ liệu đang hiển thị (đã công bố)
 * 4) Trạng thái đầy đủ / thiếu / lỗi
 */
export function deriveFourSyncIndicators(params: {
  syncState: SyncStateRecord | null | undefined;
  workspace: WorkspaceConfig;
  reportAggregate: ReportAggregateSnapshot | null | undefined;
  isSyncingLocal?: boolean;
  allFirestoreComplete?: boolean;
}): FourSyncIndicators {
  const { syncState, workspace, reportAggregate, isSyncingLocal = false, allFirestoreComplete = true } = params;

  const publishedVersion = Math.max(
    Number(syncState?.publishedSyncVersion ?? 0),
    Number(reportAggregate?.syncVersion ?? 0),
    Number(workspace.sheetSyncVersion ?? 0),
  );

  const isRunning = isSyncingLocal || syncState?.status === 'running';
  const lastAttemptAt = syncState?.lastAttemptAt || workspace.lastSheetsSyncAt || null;
  const lastSuccessAt =
    syncState?.lastSuccessAt ||
    (publishedVersion > 0 ? reportAggregate?.computedAt || workspace.lastSheetsSyncAt || null : null);

  let lastAttemptStatus: FourSyncIndicators['lastAttemptStatus'] = 'never';
  if (isRunning) {
    lastAttemptStatus = 'running';
  } else if (syncState?.lastAttemptStatus) {
    lastAttemptStatus = syncState.lastAttemptStatus;
  } else if (lastSuccessAt) {
    lastAttemptStatus = 'completed';
  }

  const lastAttemptLabelMap: Record<FourSyncIndicators['lastAttemptStatus'], string> = {
    running: 'Đang chạy đồng bộ...',
    completed: 'Thành công',
    partial_error: 'Có dòng lỗi/chưa đủ',
    failed: 'Thất bại',
    conflict_skipped: 'Bỏ qua (chống chạy trùng)',
    never: 'Chưa từng thử',
  };

  let completenessStatus: SyncCompletenessStatus = syncState?.completenessStatus ?? 'never_synced';
  if (publishedVersion === 0 && !lastAttemptAt) {
    completenessStatus = 'never_synced';
  } else if (syncState?.lastAttemptStatus === 'failed' || syncState?.pausedDueToAuthError) {
    completenessStatus = 'error';
  } else if (
    !allFirestoreComplete ||
    reportAggregate?.unpublishedSync ||
    (reportAggregate && !reportAggregate.allRequiredTabsValid) ||
    syncState?.completenessStatus === 'incomplete'
  ) {
    completenessStatus = 'incomplete';
  } else if (
    reportAggregate &&
    reportAggregate.totalErrorRows > 0
  ) {
    completenessStatus = 'incomplete';
  } else if (publishedVersion > 0) {
    completenessStatus = 'complete';
  }

  const completenessLabelMap: Record<SyncCompletenessStatus, string> = {
    complete: 'Đầy đủ 5/5 tab',
    incomplete: 'Thiếu dữ liệu / Có dòng lỗi',
    error: 'Lỗi đồng bộ',
    never_synced: 'Chưa đồng bộ',
  };

  return {
    lastAttemptAt,
    lastAttemptStatus,
    lastAttemptLabel: lastAttemptLabelMap[lastAttemptStatus],
    lastSuccessAt,
    publishedVersion,
    completenessStatus,
    completenessLabel: completenessLabelMap[completenessStatus],
    isRunning,
    pausedDueToAuthError: Boolean(syncState?.pausedDueToAuthError),
    consecutiveFailures: Math.max(0, Number(syncState?.consecutiveFailures ?? 0)),
    nextRetryAfterAt: syncState?.nextRetryAfterAt || null,
    summaryText: syncState?.lastAttemptSummary || '',
  };
}
