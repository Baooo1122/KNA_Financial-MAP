import crypto from 'node:crypto';
import {
  isDateLocked,
  isDateWithinActiveUnlockWindow,
  parseGoogleSheetUrl,
} from '../domain/engine.ts';
import type { WorkspaceMemberRecord } from '../domain/iamV22.ts';
import type { SheetWriteStatus, WorkspaceConfig } from '../domain/types.ts';
import {
  authorizeSheetWriteActionServer,
  type ServerSheetWriteTarget,
} from './authMiddleware.ts';

export interface CommonFundSheetWritePayload {
  idempotencyKey: string;
  knaRowId: string;
  entryCode: string;
  date: string; // YYYY-MM-DD
  entityId: string;
  category: string;
  vendor: string;
  description: string;
  amount: number;
  paymentStatus: 'paid' | 'pending';
  note?: string;
  sheetUrl?: string;
  tabName?: string;
}

export interface InvestmentSheetWritePayload {
  idempotencyKey: string;
  knaRowId: string;
  code: string;
  date: string; // YYYY-MM-DD
  entityId: string;
  assetClass: 'term_deposit' | 'bond' | 'equity_fund' | 'capital_project';
  name: string;
  institution: string;
  principalAmount: number;
  expectedYieldPct: number;
  maturityDate?: string;
  note?: string;
  sheetUrl?: string;
  tabName?: string;
}

export interface SheetWriteExecutionResult {
  ok: boolean;
  status: SheetWriteStatus;
  idempotencyKey: string;
  knaRowId: string;
  targetFile: 'KNA_Quy_chi_chung' | 'KNA_Dau_tu';
  targetTab: string;
  updatedRange?: string;
  readbackVerified: boolean;
  sandboxMode: boolean;
  deduplicated?: boolean;
  attempts: number;
  syncedAt?: string;
  protectedColumnsSkipped: number[];
  code?: string;
  message: string;
}

interface IdempotencyLedgerEntry {
  result: SheetWriteExecutionResult;
  updatedAtMs: number;
}

export interface SheetsWriteFetchDeps {
  fetchImpl?: typeof fetch;
  allowLiveWriteOverride?: boolean;
  nowISO?: string;
  simulateNetworkErrorOnce?: boolean;
}

const idempotencyLedger = new Map<string, IdempotencyLedgerEntry>();
const inFlightWrites = new Set<string>();
const simulatedSandboxRows = new Map<string, { rowIndex: number; row: string[] }>();
let sandboxRowCounter = 100;

export function resetSheetsWriteServiceStateForTests(): void {
  idempotencyLedger.clear();
  inFlightWrites.clear();
  simulatedSandboxRows.clear();
  sandboxRowCounter = 100;
}

export function getSheetWriteStatusByIdempotencyKey(
  idempotencyKey: string,
): SheetWriteExecutionResult | null {
  return idempotencyLedger.get(idempotencyKey)?.result ?? null;
}

/**
 * Trung hòa công thức độc hại (Formula Injection) cho mọi ô chuỗi ghi vào Google Sheets.
 */
export function sanitizeCellTextForSheet(value: string | undefined | null): string {
  const cleaned = String(value ?? '').replace(/[\r\n\t]+/g, ' ').trim();
  if (!cleaned) return '';
  if (/^[=+\-@]/.test(cleaned)) {
    return `'${cleaned}`;
  }
  return cleaned;
}

export function generateImmutableKnaRowId(target: ServerSheetWriteTarget): string {
  const prefix = target === 'common_fund' ? 'KNA-QCC' : 'KNA-INV';
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  const stamp = Date.now().toString(36).toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}

export function quoteSheetTabName(tabName: string): string {
  const safe = tabName.trim().replace(/'/g, "''");
  return `'${safe}'`;
}

export function buildProtectedAndFormulaColumnMask(params: {
  protectedRanges?: Array<{
    range?: { startColumnIndex?: number; endColumnIndex?: number };
  }>;
  sampleFormulaRow?: unknown[];
  headerRow?: string[];
  totalColumns: number;
}): Set<number> {
  const blocked = new Set<number>();

  for (const pr of params.protectedRanges ?? []) {
    const start = pr.range?.startColumnIndex;
    const end = pr.range?.endColumnIndex;
    if (typeof start === 'number' && typeof end === 'number' && end > start) {
      // Nếu chỉ bảo vệ một số cột cụ thể (không phải toàn bộ sheet 26+ cột) -> chừa trống các cột đó
      if (end - start <= Math.max(params.totalColumns - 2, 1)) {
        for (let c = start; c < end && c < params.totalColumns; c += 1) {
          blocked.add(c);
        }
      }
    }
  }

  const sample = params.sampleFormulaRow ?? [];
  for (let c = 0; c < Math.min(sample.length, params.totalColumns); c += 1) {
    const cell = sample[c];
    if (typeof cell === 'string' && cell.trim().startsWith('=')) {
      blocked.add(c);
    }
  }

  return blocked;
}

export function applyProtectedColumnMask(
  rowValues: Array<string | number>,
  blockedColumns: ReadonlySet<number>,
): { maskedRow: Array<string | number>; skippedColumns: number[] } {
  const skippedColumns: number[] = [];
  const maskedRow = rowValues.map((val, idx) => {
    if (blockedColumns.has(idx)) {
      skippedColumns.push(idx);
      return '';
    }
    return val;
  });
  return { maskedRow, skippedColumns };
}

function isLiveSheetsWriteEnabled(override?: boolean): boolean {
  if (typeof override === 'boolean') return override;
  return String(process.env.ALLOW_LIVE_SHEETS_WRITE || '').trim().toLowerCase() === 'true';
}

function formatCommonFundRow(payload: CommonFundSheetWritePayload, actorEmail: string, nowISO: string): Array<string | number> {
  return [
    sanitizeCellTextForSheet(payload.knaRowId),
    sanitizeCellTextForSheet(payload.entryCode),
    sanitizeCellTextForSheet(payload.date),
    sanitizeCellTextForSheet(payload.entityId),
    sanitizeCellTextForSheet(payload.category),
    sanitizeCellTextForSheet(payload.vendor),
    sanitizeCellTextForSheet(payload.description),
    Math.round(Number(payload.amount) || 0),
    payload.paymentStatus === 'paid' ? 'Đã chi' : 'Chờ chi',
    sanitizeCellTextForSheet(payload.note || ''),
    sanitizeCellTextForSheet(actorEmail),
    nowISO,
  ];
}

function formatInvestmentRow(payload: InvestmentSheetWritePayload, actorEmail: string, nowISO: string): Array<string | number> {
  const classLabels: Record<InvestmentSheetWritePayload['assetClass'], string> = {
    term_deposit: 'Tiền gửi có kỳ hạn',
    bond: 'Trái phiếu',
    equity_fund: 'Cổ phiếu / Quỹ đầu tư',
    capital_project: 'Dự án góp vốn',
  };
  return [
    sanitizeCellTextForSheet(payload.knaRowId),
    sanitizeCellTextForSheet(payload.code),
    sanitizeCellTextForSheet(payload.date),
    sanitizeCellTextForSheet(payload.entityId),
    classLabels[payload.assetClass] ?? payload.assetClass,
    sanitizeCellTextForSheet(payload.name),
    sanitizeCellTextForSheet(payload.institution),
    Math.round(Number(payload.principalAmount) || 0),
    Number.isFinite(payload.expectedYieldPct) ? Number(payload.expectedYieldPct.toFixed(2)) : 0,
    sanitizeCellTextForSheet(payload.maturityDate || ''),
    sanitizeCellTextForSheet(payload.note || ''),
    sanitizeCellTextForSheet(actorEmail),
    nowISO,
  ];
}

async function performLiveGoogleSheetsAppend(params: {
  spreadsheetId: string;
  targetTab: string;
  knaRowId: string;
  rowValues: Array<string | number>;
  accessToken: string;
  fetchImpl: typeof fetch;
}): Promise<{
  ok: boolean;
  updatedRange?: string;
  readbackVerified: boolean;
  deduplicated?: boolean;
  protectedColumnsSkipped: number[];
  errorCode?: string;
  errorMessage?: string;
}> {
  const { spreadsheetId, targetTab, knaRowId, rowValues, accessToken, fetchImpl } = params;
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };
  const encodedTab = encodeURIComponent(quoteSheetTabName(targetTab));

  // 1. Đọc metadata sheet (protectedRanges) để tránh ghi đè vùng/cột bảo vệ
  const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId,
  )}?fields=sheets(properties(sheetId,title),protectedRanges(range))`;
  const metaRes = await fetchImpl(metaUrl, { headers });
  if (!metaRes.ok) {
    return {
      ok: false,
      readbackVerified: false,
      protectedColumnsSkipped: [],
      errorCode: 'SHEETS_METADATA_ERROR',
      errorMessage: `Không thể kiểm tra cấu trúc file Google Sheets (HTTP ${metaRes.status}).`,
    };
  }
  const metaJson = (await metaRes.json()) as {
    sheets?: Array<{
      properties?: { title?: string };
      protectedRanges?: Array<{ range?: { startColumnIndex?: number; endColumnIndex?: number } }>;
    }>;
  };
  const matchedSheet = (metaJson.sheets ?? []).find(
    (s) => (s.properties?.title ?? '').trim().toLowerCase() === targetTab.trim().toLowerCase(),
  );
  if (!matchedSheet) {
    return {
      ok: false,
      readbackVerified: false,
      protectedColumnsSkipped: [],
      errorCode: 'TARGET_TAB_NOT_FOUND',
      errorMessage: `Không tìm thấy tab "${targetTab}" trong file Google Sheets đã cấu hình.`,
    };
  }

  // 2. Đọc cột A & 5 dòng đầu với FORMULA để kiểm tra chống trùng knaRowId + bảo vệ cột công thức
  const checkUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId,
  )}/values/${encodedTab}!A1:P500?valueRenderOption=FORMULA`;
  const checkRes = await fetchImpl(checkUrl, { headers });
  let sampleFormulaRow: unknown[] = [];
  if (checkRes.ok) {
    const checkJson = (await checkRes.json()) as { values?: unknown[][] };
    const rows = checkJson.values ?? [];
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i] ?? [];
      if (r.some((cell) => String(cell ?? '').trim() === knaRowId)) {
        return {
          ok: true,
          updatedRange: `${quoteSheetTabName(targetTab)}!A${i + 1}`,
          readbackVerified: true,
          deduplicated: true,
          protectedColumnsSkipped: [],
        };
      }
      if (i >= 1 && sampleFormulaRow.length === 0 && r.length > 0) {
        sampleFormulaRow = r;
      }
    }
  }

  const blockedCols = buildProtectedAndFormulaColumnMask({
    protectedRanges: matchedSheet.protectedRanges,
    sampleFormulaRow,
    totalColumns: rowValues.length,
  });
  const { maskedRow, skippedColumns } = applyProtectedColumnMask(rowValues, blockedCols);

  // 3. Append dòng mới với INSERT_ROWS (không bao giờ ghi đè dòng dữ liệu hay công thức sẵn có)
  const appendUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId,
  )}/values/${encodedTab}!A1:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS&includeValuesInResponse=true`;

  const appendRes = await fetchImpl(appendUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      majorDimension: 'ROWS',
      values: [maskedRow],
    }),
  });
  if (!appendRes.ok) {
    const errText = await appendRes.text().catch(() => '');
    return {
      ok: false,
      readbackVerified: false,
      protectedColumnsSkipped: skippedColumns,
      errorCode: 'SHEETS_APPEND_FAILED',
      errorMessage: `Ghi Google Sheets thất bại (HTTP ${appendRes.status}): ${errText.slice(0, 180)}`,
    };
  }

  const appendJson = (await appendRes.json()) as {
    updates?: { updatedRange?: string };
  };
  const updatedRange = appendJson.updates?.updatedRange;
  if (!updatedRange) {
    return {
      ok: false,
      readbackVerified: false,
      protectedColumnsSkipped: skippedColumns,
      errorCode: 'SHEETS_MISSING_RANGE',
      errorMessage: 'Google Sheets không trả về vùng dòng đã ghi để đối chiếu.',
    };
  }

  // 4. Đọc đối chiếu ngược sau khi ghi (post-write readback verification)
  const readbackUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId,
  )}/values/${encodeURIComponent(updatedRange)}`;
  const readbackRes = await fetchImpl(readbackUrl, { headers });
  if (!readbackRes.ok) {
    return {
      ok: false,
      updatedRange,
      readbackVerified: false,
      protectedColumnsSkipped: skippedColumns,
      errorCode: 'READBACK_FAILED',
      errorMessage: 'Đã gửi dữ liệu nhưng không đọc đối chiếu lại được dòng vừa ghi.',
    };
  }
  const readbackJson = (await readbackRes.json()) as { values?: unknown[][] };
  const verified = (readbackJson.values ?? []).some((r) =>
    r.some((cell) => String(cell ?? '').trim() === knaRowId),
  );

  if (!verified) {
    return {
      ok: false,
      updatedRange,
      readbackVerified: false,
      protectedColumnsSkipped: skippedColumns,
      errorCode: 'READBACK_MISMATCH',
      errorMessage: 'Đối chiếu sau khi ghi không tìm thấy mã dòng bất biến vừa ghi.',
    };
  }

  return {
    ok: true,
    updatedRange,
    readbackVerified: true,
    protectedColumnsSkipped: skippedColumns,
  };
}

async function executeProtectedSheetWrite(params: {
  target: ServerSheetWriteTarget;
  actor: WorkspaceMemberRecord | null | undefined;
  workspace: WorkspaceConfig;
  mode: 'demo' | 'live';
  idempotencyKey: string;
  knaRowId: string;
  txDate: string;
  entityId: string;
  amount: number;
  sheetUrl?: string;
  targetTab: string;
  rowValues: Array<string | number>;
  accessToken?: string;
  deps?: SheetsWriteFetchDeps;
}): Promise<SheetWriteExecutionResult> {
  const {
    target,
    actor,
    workspace,
    mode,
    idempotencyKey,
    knaRowId,
    txDate,
    entityId,
    amount,
    sheetUrl,
    targetTab,
    rowValues,
    accessToken,
    deps,
  } = params;
  const targetFile: 'KNA_Quy_chi_chung' | 'KNA_Dau_tu' =
    target === 'common_fund' ? 'KNA_Quy_chi_chung' : 'KNA_Dau_tu';
  const nowISO = deps?.nowISO ?? new Date().toISOString();

  // Kiểm soát 1: Validate dữ liệu cơ bản & ID bất biến
  if (!idempotencyKey || idempotencyKey.trim().length < 6 || !knaRowId || knaRowId.trim().length < 6) {
    return {
      ok: false,
      status: 'write_error',
      idempotencyKey,
      knaRowId,
      targetFile,
      targetTab,
      readbackVerified: false,
      sandboxMode: mode === 'demo',
      attempts: 1,
      protectedColumnsSkipped: [],
      code: 'INVALID_IDEMPOTENCY_OR_ROW_ID',
      message: 'Thiếu mã khóa chống ghi trùng (idempotencyKey) hoặc mã dòng bất biến (knaRowId).',
    };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(txDate)) {
    return {
      ok: false,
      status: 'write_error',
      idempotencyKey,
      knaRowId,
      targetFile,
      targetTab,
      readbackVerified: false,
      sandboxMode: mode === 'demo',
      attempts: 1,
      protectedColumnsSkipped: [],
      code: 'INVALID_DATE',
      message: 'Ngày giao dịch không đúng định dạng YYYY-MM-DD.',
    };
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return {
      ok: false,
      status: 'write_error',
      idempotencyKey,
      knaRowId,
      targetFile,
      targetTab,
      readbackVerified: false,
      sandboxMode: mode === 'demo',
      attempts: 1,
      protectedColumnsSkipped: [],
      code: 'INVALID_AMOUNT',
      message: 'Số tiền phải lớn hơn 0.',
    };
  }

  // Kiểm soát 2: Kiểm tra quyền phía server
  const auth = authorizeSheetWriteActionServer({
    actor,
    target,
    entityId,
    nowISO,
  });
  if (!auth.ok) {
    return {
      ok: false,
      status: 'write_error',
      idempotencyKey,
      knaRowId,
      targetFile,
      targetTab,
      readbackVerified: false,
      sandboxMode: mode === 'demo',
      attempts: 1,
      protectedColumnsSkipped: [],
      code: auth.code ?? 'FORBIDDEN',
      message: auth.message ?? 'Không đủ quyền ghi dữ liệu về Google Sheets.',
    };
  }

  // Kiểm soát 3: Kiểm tra khóa sổ kỳ tài chính
  const nowMs = Number.isFinite(Date.parse(nowISO)) ? Date.parse(nowISO) : Date.now();
  const isPeriodBlocked =
    Boolean(workspace.closedThroughDate) &&
    isDateLocked(txDate, workspace.closedThroughDate) &&
    !isDateWithinActiveUnlockWindow(txDate, workspace, actor?.uid, nowMs);
  if (isPeriodBlocked) {
    return {
      ok: false,
      status: 'write_error',
      idempotencyKey,
      knaRowId,
      targetFile,
      targetTab,
      readbackVerified: false,
      sandboxMode: mode === 'demo',
      attempts: 1,
      protectedColumnsSkipped: [],
      code: 'PERIOD_LOCKED',
      message: `Ngày ${txDate} thuộc kỳ đã khóa sổ (đến ${workspace.closedThroughDate}). Không thể ghi thêm dòng mới.`,
    };
  }

  // Kiểm soát 4: Chống ghi trùng khi bấm đúp / gửi lại (Single-flight + Idempotency Ledger)
  const existing = idempotencyLedger.get(idempotencyKey);
  if (existing && existing.result.status === 'synced') {
    return {
      ...existing.result,
      deduplicated: true,
      message: `Giao dịch ${knaRowId} đã được ghi đồng bộ trước đó tại ${existing.result.updatedRange ?? targetTab} (bỏ qua ghi trùng).`,
    };
  }

  if (inFlightWrites.has(idempotencyKey)) {
    return {
      ok: false,
      status: 'saving',
      idempotencyKey,
      knaRowId,
      targetFile,
      targetTab,
      readbackVerified: false,
      sandboxMode: mode === 'demo',
      attempts: (existing?.result.attempts ?? 0) + 1,
      protectedColumnsSkipped: [],
      code: 'WRITE_IN_PROGRESS',
      message: 'Yêu cầu ghi đang được xử lý. Hệ thống tự động chặn ghi trùng do bấm đúp.',
    };
  }

  const nextAttempt = (existing?.result.attempts ?? 0) + 1;
  inFlightWrites.add(idempotencyKey);

  try {
    // Kiểm soát 5: Chế độ an toàn Demo / Sandbox (TUYỆT ĐỐI không chạm Google Sheets thật!)
    const liveAllowed = mode === 'live' && isLiveSheetsWriteEnabled(deps?.allowLiveWriteOverride);

    if (deps?.simulateNetworkErrorOnce && nextAttempt === 1) {
      const errResult: SheetWriteExecutionResult = {
        ok: false,
        status: 'write_error',
        idempotencyKey,
        knaRowId,
        targetFile,
        targetTab,
        readbackVerified: false,
        sandboxMode: !liveAllowed,
        attempts: nextAttempt,
        protectedColumnsSkipped: [],
        code: 'SIMULATED_NETWORK_TIMEOUT',
        message: 'Mất kết nối tạm thời tới Google Sheets. Nhấn "Thử lại" để đồng bộ cùng mã ID không trùng dòng.',
      };
      idempotencyLedger.set(idempotencyKey, { result: errResult, updatedAtMs: Date.now() });
      return errResult;
    }

    if (mode === 'demo') {
      const existingSandbox = simulatedSandboxRows.get(knaRowId);
      const rowIndex = existingSandbox ? existingSandbox.rowIndex : ++sandboxRowCounter;
      const strRow = rowValues.map((v) => String(v));
      if (!existingSandbox) {
        simulatedSandboxRows.set(knaRowId, { rowIndex, row: strRow });
      }
      const updatedRange = `${quoteSheetTabName(targetTab)}!A${rowIndex}:L${rowIndex}`;
      const result: SheetWriteExecutionResult = {
        ok: true,
        status: 'synced',
        idempotencyKey,
        knaRowId,
        targetFile,
        targetTab,
        updatedRange,
        readbackVerified: true,
        sandboxMode: true,
        deduplicated: Boolean(existingSandbox),
        attempts: nextAttempt,
        syncedAt: nowISO,
        protectedColumnsSkipped: [],
        message: `Đã ghi & đối chiếu thành công trong Sandbox Demo (${targetFile} · ${updatedRange}). Không tác động Google Sheets thật.`,
      };
      idempotencyLedger.set(idempotencyKey, { result, updatedAtMs: Date.now() });
      return result;
    }

    // Chế độ Live nhưng chưa bật cờ ghi thật hoặc thiếu URL / token -> chuyển trạng thái Chờ đồng bộ (an toàn 100%)
    const parsed = sheetUrl ? parseGoogleSheetUrl(sheetUrl) : null;
    if (!liveAllowed || !parsed?.spreadsheetId || !accessToken) {
      const reason = !liveAllowed
        ? 'Chế độ bảo vệ an toàn đang bật (ALLOW_LIVE_SHEETS_WRITE=false) — dữ liệu được lưu với mã bất biến và đặt trạng thái Chờ đồng bộ, chưa ghi vào Google Sheets thật.'
        : !parsed?.spreadsheetId
          ? `Chưa cấu hình URL Google Sheets hợp lệ cho ${targetFile}. Dữ liệu đặt trạng thái Chờ đồng bộ.`
          : 'Thiếu phiên OAuth Google Sheets hợp lệ. Dữ liệu đặt trạng thái Chờ đồng bộ.';
      const pendingResult: SheetWriteExecutionResult = {
        ok: true,
        status: 'pending_sync',
        idempotencyKey,
        knaRowId,
        targetFile,
        targetTab,
        readbackVerified: false,
        sandboxMode: !liveAllowed,
        attempts: nextAttempt,
        protectedColumnsSkipped: [],
        code: !liveAllowed ? 'LIVE_WRITE_GUARD_ENABLED' : 'AWAITING_SHEETS_CREDENTIALS',
        message: reason,
      };
      idempotencyLedger.set(idempotencyKey, { result: pendingResult, updatedAtMs: Date.now() });
      return pendingResult;
    }

    // Chế độ Live đã mở cờ tường minh + có token + có URL hợp lệ -> thực thi ghi + kiểm tra công thức + đọc đối chiếu ngược
    const liveExec = await performLiveGoogleSheetsAppend({
      spreadsheetId: parsed.spreadsheetId,
      targetTab,
      knaRowId,
      rowValues,
      accessToken,
      fetchImpl: deps?.fetchImpl ?? fetch,
    });

    if (!liveExec.ok) {
      const failResult: SheetWriteExecutionResult = {
        ok: false,
        status: 'write_error',
        idempotencyKey,
        knaRowId,
        targetFile,
        targetTab,
        updatedRange: liveExec.updatedRange,
        readbackVerified: liveExec.readbackVerified,
        sandboxMode: false,
        attempts: nextAttempt,
        protectedColumnsSkipped: liveExec.protectedColumnsSkipped,
        code: liveExec.errorCode ?? 'SHEETS_WRITE_ERROR',
        message: liveExec.errorMessage ?? 'Không thể ghi dữ liệu vào Google Sheets.',
      };
      idempotencyLedger.set(idempotencyKey, { result: failResult, updatedAtMs: Date.now() });
      return failResult;
    }

    const okResult: SheetWriteExecutionResult = {
      ok: true,
      status: 'synced',
      idempotencyKey,
      knaRowId,
      targetFile,
      targetTab,
      updatedRange: liveExec.updatedRange,
      readbackVerified: liveExec.readbackVerified,
      sandboxMode: false,
      deduplicated: liveExec.deduplicated,
      attempts: nextAttempt,
      syncedAt: nowISO,
      protectedColumnsSkipped: liveExec.protectedColumnsSkipped,
      message: liveExec.deduplicated
        ? `Dòng ${knaRowId} đã tồn tại trên ${targetFile} (${liveExec.updatedRange}) — giữ nguyên không ghi trùng.`
        : `Đã ghi vào ${targetFile} (${liveExec.updatedRange}) và đọc đối chiếu thành công.`,
    };
    idempotencyLedger.set(idempotencyKey, { result: okResult, updatedAtMs: Date.now() });
    return okResult;
  } finally {
    inFlightWrites.delete(idempotencyKey);
  }
}

export async function executeCommonFundSheetWrite(params: {
  actor: WorkspaceMemberRecord | null | undefined;
  workspace: WorkspaceConfig;
  mode: 'demo' | 'live';
  payload: CommonFundSheetWritePayload;
  accessToken?: string;
  deps?: SheetsWriteFetchDeps;
}): Promise<SheetWriteExecutionResult> {
  const targetTab =
    params.payload.tabName?.trim() ||
    params.workspace.sheetTabNames?.commonFundJournal?.trim() ||
    'Nhật ký quỹ';
  const sheetUrl =
    params.payload.sheetUrl?.trim() || params.workspace.driveLinks?.shared_fund?.url || '';
  const nowISO = params.deps?.nowISO ?? new Date().toISOString();

  return executeProtectedSheetWrite({
    target: 'common_fund',
    actor: params.actor,
    workspace: params.workspace,
    mode: params.mode,
    idempotencyKey: params.payload.idempotencyKey,
    knaRowId: params.payload.knaRowId,
    txDate: params.payload.date,
    entityId: params.payload.entityId,
    amount: params.payload.amount,
    sheetUrl,
    targetTab,
    rowValues: formatCommonFundRow(params.payload, params.actor?.email ?? 'unknown', nowISO),
    accessToken: params.accessToken,
    deps: params.deps,
  });
}

export async function executeInvestmentSheetWrite(params: {
  actor: WorkspaceMemberRecord | null | undefined;
  workspace: WorkspaceConfig;
  mode: 'demo' | 'live';
  payload: InvestmentSheetWritePayload;
  accessToken?: string;
  deps?: SheetsWriteFetchDeps;
}): Promise<SheetWriteExecutionResult> {
  const targetTab =
    params.payload.tabName?.trim() ||
    params.workspace.sheetTabNames?.investments?.trim() ||
    'Đầu tư tài chính';
  const sheetUrl =
    params.payload.sheetUrl?.trim() ||
    params.workspace.driveLinks?.investment?.url ||
    params.workspace.driveLinks?.finance?.url ||
    '';
  const nowISO = params.deps?.nowISO ?? new Date().toISOString();

  return executeProtectedSheetWrite({
    target: 'investment',
    actor: params.actor,
    workspace: params.workspace,
    mode: params.mode,
    idempotencyKey: params.payload.idempotencyKey,
    knaRowId: params.payload.knaRowId,
    txDate: params.payload.date,
    entityId: params.payload.entityId,
    amount: params.payload.principalAmount,
    sheetUrl,
    targetTab,
    rowValues: formatInvestmentRow(params.payload, params.actor?.email ?? 'unknown', nowISO),
    accessToken: params.accessToken,
    deps: params.deps,
  });
}
