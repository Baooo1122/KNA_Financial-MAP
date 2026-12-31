// ============================================================================
// KNA FINANCE HUB V4.2 — UNIFIED SAFE API CLIENT
// Xử lý an toàn 100% mọi tình huống phản hồi HTTP:
// - HTTP 200 JSON hợp lệ (hỗ trợ cả chuẩn mới { ok, data, requestId, timestamp } và response cũ)
// - HTTP 200 nhưng trả về HTML (SPA fallback / Cloudflare static assets)
// - HTTP 204 hoặc response body trống (loại bỏ triệt để Unexpected end of JSON input)
// - HTTP 400, 401, 403, 404, 405, 409, 429, 500, 502, 503, 504
// - Timeout, lỗi mạng, JSON không hợp lệ
// Không bao giờ hiển thị lỗi JavaScript thô cho người dùng; giữ đủ chi tiết kỹ thuật cho Admin.
// ============================================================================

export const BACKEND_UNAVAILABLE_MESSAGE_VI =
  'Không thể kết nối máy chủ đồng bộ. Vui lòng liên hệ Quản trị viên.';

export type ApiErrorCode =
  | 'BACKEND_UNAVAILABLE'
  | 'HTML_RESPONSE_NOT_JSON'
  | 'EMPTY_RESPONSE'
  | 'INVALID_JSON'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'METHOD_NOT_ALLOWED'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR'
  | 'API_ERROR';

export interface ApiTechnicalDetails {
  endpoint: string;
  method: string;
  httpStatus: number;
  code: string;
  requestId: string;
  timestamp: string;
  serverMessage: string;
  contentType?: string;
  rawSnippet?: string;
}

export interface ApiClientSuccess<T = Record<string, unknown>> {
  ok: true;
  status: number;
  data: T;
  raw: Record<string, unknown>;
  requestId: string;
  timestamp: string;
}

export interface ApiClientFailure {
  ok: false;
  status: number;
  code: string;
  userMessage: string;
  backendUnavailable: boolean;
  technical: ApiTechnicalDetails;
  raw: Record<string, unknown> | null;
}

export type ApiClientResult<T = Record<string, unknown>> =
  | ApiClientSuccess<T>
  | ApiClientFailure;

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export function extractErrorFromApiPayload(payload: Record<string, unknown> | null): {
  code?: string;
  message?: string;
} {
  if (!payload) return {};
  const errField = payload.error;
  if (errField && typeof errField === 'object') {
    const obj = errField as { code?: unknown; message?: unknown };
    return {
      code:
        typeof obj.code === 'string' && obj.code.trim()
          ? obj.code.trim()
          : typeof payload.code === 'string'
            ? payload.code.trim()
            : undefined,
      message:
        typeof obj.message === 'string' && obj.message.trim()
          ? obj.message.trim()
          : typeof payload.message === 'string'
            ? payload.message.trim()
            : undefined,
    };
  }
  const message =
    typeof errField === 'string' && errField.trim()
      ? errField.trim()
      : typeof payload.message === 'string' && payload.message.trim()
        ? payload.message.trim()
        : undefined;
  const code =
    typeof payload.code === 'string' && payload.code.trim() ? payload.code.trim() : undefined;
  return { code, message };
}

function isHtmlBody(text: string, contentType: string): boolean {
  const ct = contentType.toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml')) return true;
  const trimmed = text.trimStart().toLowerCase();
  return (
    trimmed.startsWith('<!doctype html') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<head') ||
    trimmed.startsWith('<body')
  );
}

function mapHttpStatusToError(status: number, serverMessage?: string): {
  code: ApiErrorCode;
  userMessage: string;
  backendUnavailable: boolean;
} {
  if (status === 400) {
    return {
      code: 'BAD_REQUEST',
      userMessage: serverMessage || 'Dữ liệu gửi lên máy chủ chưa hợp lệ. Vui lòng kiểm tra lại.',
      backendUnavailable: false,
    };
  }
  if (status === 401) {
    return {
      code: 'UNAUTHORIZED',
      userMessage:
        serverMessage || 'Phiên đăng nhập hoặc quyền truy cập đã hết hạn. Vui lòng đăng nhập lại.',
      backendUnavailable: false,
    };
  }
  if (status === 403) {
    return {
      code: 'FORBIDDEN',
      userMessage:
        serverMessage || 'Tài khoản không có quyền thực hiện thao tác này trên máy chủ.',
      backendUnavailable: false,
    };
  }
  if (status === 404) {
    return {
      code: 'NOT_FOUND',
      userMessage: serverMessage || BACKEND_UNAVAILABLE_MESSAGE_VI,
      backendUnavailable: !serverMessage,
    };
  }
  if (status === 405) {
    return {
      code: 'METHOD_NOT_ALLOWED',
      userMessage: BACKEND_UNAVAILABLE_MESSAGE_VI,
      backendUnavailable: true,
    };
  }
  if (status === 409) {
    return {
      code: 'CONFLICT',
      userMessage:
        serverMessage || 'Yêu cầu đang xung đột với một thao tác khác. Vui lòng thử lại sau giây lát.',
      backendUnavailable: false,
    };
  }
  if (status === 429) {
    return {
      code: 'RATE_LIMITED',
      userMessage:
        serverMessage || 'Hệ thống đang nhận quá nhiều yêu cầu. Vui lòng đợi 30–60 giây rồi thử lại.',
      backendUnavailable: false,
    };
  }
  if (status === 502 || status === 503 || status === 504) {
    return {
      code: 'BACKEND_UNAVAILABLE',
      userMessage: BACKEND_UNAVAILABLE_MESSAGE_VI,
      backendUnavailable: true,
    };
  }
  if (status >= 500) {
    return {
      code: 'SERVER_ERROR',
      userMessage:
        serverMessage || 'Máy chủ xử lý gặp sự cố tạm thời. Vui lòng thử lại hoặc liên hệ Quản trị viên.',
      backendUnavailable: false,
    };
  }
  return {
    code: 'API_ERROR',
    userMessage: serverMessage || 'Không thể hoàn tất yêu cầu tới máy chủ.',
    backendUnavailable: false,
  };
}

export async function apiRequest<T = Record<string, unknown>>(
  endpoint: string,
  options: ApiRequestOptions = {},
): Promise<ApiClientResult<T>> {
  const method = options.method ?? 'GET';
  const timeoutMs = options.timeoutMs ?? 45_000;
  const timestamp = new Date().toISOString();
  const fetchFn = options.fetchImpl ?? fetch;

  const controller = new AbortController();
  let timedOut = false;
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  const onExternalAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) {
      controller.abort();
    } else {
      options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers ?? {}),
  };

  try {
    const res = await fetchFn(endpoint, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    const contentType = res.headers.get('content-type') || '';
    const headerRequestId = res.headers.get('x-request-id') || `client-${Date.now().toString(36)}`;

    let rawText = '';
    try {
      rawText = await res.text();
    } catch {
      rawText = '';
    }

    const trimmedText = rawText.trim();

    // 1. Phát hiện SPA fallback / Cloudflare static assets trả HTML thay vì JSON
    if (trimmedText && isHtmlBody(trimmedText, contentType)) {
      return {
        ok: false,
        status: res.status,
        code: 'HTML_RESPONSE_NOT_JSON',
        userMessage: BACKEND_UNAVAILABLE_MESSAGE_VI,
        backendUnavailable: true,
        raw: null,
        technical: {
          endpoint,
          method,
          httpStatus: res.status,
          code: 'HTML_RESPONSE_NOT_JSON',
          requestId: headerRequestId,
          timestamp,
          contentType,
          serverMessage:
            'Endpoint API nhận về trang HTML thay vì JSON (SPA fallback hoặc Worker backend chưa được định tuyến).',
          rawSnippet: trimmedText.slice(0, 160),
        },
      };
    }

    // 2. Phát hiện HTTP 204 hoặc response body rỗng (nguyên nhân gốc gây Unexpected end of JSON input)
    if (res.status === 204 || !trimmedText) {
      const mapped = mapHttpStatusToError(res.status);
      const isStaticMissing = res.status === 200 || res.status === 204 || res.status === 404 || res.status === 405;
      return {
        ok: false,
        status: res.status,
        code: isStaticMissing ? 'BACKEND_UNAVAILABLE' : mapped.code,
        userMessage: isStaticMissing ? BACKEND_UNAVAILABLE_MESSAGE_VI : mapped.userMessage,
        backendUnavailable: isStaticMissing || mapped.backendUnavailable,
        raw: null,
        technical: {
          endpoint,
          method,
          httpStatus: res.status,
          code: isStaticMissing ? 'EMPTY_RESPONSE' : mapped.code,
          requestId: headerRequestId,
          timestamp,
          contentType,
          serverMessage: `Phản hồi từ máy chủ trống (HTTP ${res.status}, 0 byte).`,
        },
      };
    }

    // 3. Phân tích JSON an toàn — tuyệt đối không để SyntaxError thô văng ra UI
    let parsed: Record<string, unknown> | null = null;
    try {
      const candidate = JSON.parse(trimmedText);
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsed = candidate as Record<string, unknown>;
      } else {
        parsed = { data: candidate };
      }
    } catch {
      const isUnavailable = res.status === 404 || res.status === 405 || res.status >= 502;
      return {
        ok: false,
        status: res.status,
        code: 'INVALID_JSON',
        userMessage: isUnavailable
          ? BACKEND_UNAVAILABLE_MESSAGE_VI
          : 'Phản hồi từ máy chủ không đúng định dạng dữ liệu. Vui lòng thử lại hoặc liên hệ Quản trị viên.',
        backendUnavailable: isUnavailable,
        raw: null,
        technical: {
          endpoint,
          method,
          httpStatus: res.status,
          code: 'INVALID_JSON',
          requestId: headerRequestId,
          timestamp,
          contentType,
          serverMessage: `Máy chủ trả nội dung không phải JSON hợp lệ (HTTP ${res.status}).`,
          rawSnippet: trimmedText.slice(0, 160),
        },
      };
    }

    const bodyRequestId =
      typeof parsed.requestId === 'string' && parsed.requestId.trim()
        ? parsed.requestId.trim()
        : headerRequestId;
    const bodyTimestamp =
      typeof parsed.timestamp === 'string' && parsed.timestamp.trim()
        ? parsed.timestamp.trim()
        : timestamp;

    // 4. Lỗi HTTP hoặc payload báo ok === false
    if (!res.ok || parsed.ok === false) {
      const extracted = extractErrorFromApiPayload(parsed);
      const mapped = mapHttpStatusToError(res.status, extracted.message);
      const finalCode = extracted.code || mapped.code;
      const isBackendDown =
        mapped.backendUnavailable ||
        finalCode === 'BACKEND_UNAVAILABLE' ||
        finalCode === 'HTML_RESPONSE_NOT_JSON';

      return {
        ok: false,
        status: res.status,
        code: finalCode,
        userMessage: isBackendDown ? BACKEND_UNAVAILABLE_MESSAGE_VI : mapped.userMessage,
        backendUnavailable: isBackendDown,
        raw: parsed,
        technical: {
          endpoint,
          method,
          httpStatus: res.status,
          code: finalCode,
          requestId: bodyRequestId,
          timestamp: bodyTimestamp,
          contentType,
          serverMessage: extracted.message || mapped.userMessage,
        },
      };
    }

    // 5. Thành công — hỗ trợ cả envelope chuẩn { ok: true, data } lẫn payload cũ
    const resolvedData = (
      parsed.data !== undefined && typeof parsed.data === 'object' && parsed.data !== null
        ? parsed.data
        : parsed
    ) as T;

    return {
      ok: true,
      status: res.status,
      data: resolvedData,
      raw: parsed,
      requestId: bodyRequestId,
      timestamp: bodyTimestamp,
    };
  } catch (err) {
    const isAbort =
      timedOut || (err instanceof Error && err.name === 'AbortError');
    const code: ApiErrorCode = isAbort ? 'TIMEOUT' : 'NETWORK_ERROR';
    const userMessage = isAbort
      ? 'Yêu cầu tới máy chủ quá thời gian chờ. Vui lòng thử lại sau giây lát.'
      : BACKEND_UNAVAILABLE_MESSAGE_VI;

    return {
      ok: false,
      status: 0,
      code,
      userMessage,
      backendUnavailable: !isAbort,
      raw: null,
      technical: {
        endpoint,
        method,
        httpStatus: 0,
        code,
        requestId: `net-${Date.now().toString(36)}`,
        timestamp,
        serverMessage: err instanceof Error ? err.message : 'Lỗi kết nối mạng tới máy chủ API.',
      },
    };
  } finally {
    if (timer) clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
