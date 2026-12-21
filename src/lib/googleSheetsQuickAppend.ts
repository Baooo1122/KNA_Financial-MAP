import { parseGoogleSheetUrl } from '../domain/engine.ts';
import {
  buildExpenseSheetRowForHeaders,
  buildInvestmentSheetRowForHeaders,
} from '../domain/quickEntryParser.ts';
import type { ExpenseRecord, InvestmentRecord, LegalEntity, WorkspaceConfig } from '../domain/types.ts';

export interface SheetAppendResult {
  pushed: boolean;
  status: 'pushed' | 'skipped' | 'no_sheet_url' | 'no_token' | 'permission_denied' | 'tab_not_found' | 'error';
  message: string;
  tabName: string;
  mappedColumns: string[];
  updatedRange?: string;
  tsvLine: string;
}

function normalizeHeaderCell(val: string): string {
  return String(val ?? '').trim().normalize('NFC').toLowerCase().replace(/\s+/g, ' ');
}

function resolveTargetSpreadsheetId(workspace: WorkspaceConfig, mode: 'expense' | 'investment'): string | null {
  const candidates = [
    workspace.liveSheetUrl,
    workspace.masterSheetUrl,
    mode === 'expense' ? workspace.driveLinks?.shared_fund?.url : workspace.driveLinks?.finance?.url,
    workspace.driveLinks?.accounting?.url,
  ];
  for (const url of candidates) {
    if (!url?.trim()) continue;
    const parsed = parseGoogleSheetUrl(url);
    if (parsed?.spreadsheetId) return parsed.spreadsheetId;
  }
  return null;
}

async function fetchTabHeaderRow(params: {
  spreadsheetId: string;
  preferredTabName: string;
  fallbackKeywords: string[];
  accessToken: string;
}): Promise<{
  tabName: string;
  headers: string[];
  headerRowIndex1Based: number;
} | null> {
  const { spreadsheetId, preferredTabName, fallbackKeywords, accessToken } = params;

  // 1. Read spreadsheet tab names (lightweight metadata request)
  const metaRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties.title`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );

  if (metaRes.status === 401 || metaRes.status === 403) {
    throw new Error(`HTTP_${metaRes.status}`);
  }
  if (!metaRes.ok) {
    throw new Error(`Không đọc được cấu trúc tab Google Sheets (HTTP ${metaRes.status}).`);
  }

  const metaJson = (await metaRes.json()) as {
    sheets?: Array<{ properties?: { title?: string } }>;
  };
  const titles = (metaJson.sheets ?? [])
    .map((s) => s.properties?.title?.trim() || '')
    .filter(Boolean);

  const normPref = normalizeHeaderCell(preferredTabName);
  let resolvedTab =
    titles.find((t) => normalizeHeaderCell(t) === normPref) ||
    titles.find((t) => normalizeHeaderCell(t).includes(normPref)) ||
    titles.find((t) => fallbackKeywords.some((kw) => normalizeHeaderCell(t).includes(kw))) ||
    '';

  if (!resolvedTab) return null;

  const safeTab = resolvedTab.replace(/'/g, "''");
  const range = encodeURIComponent(`'${safeTab}'!A1:AZ15`);
  const valRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${range}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (valRes.status === 401 || valRes.status === 403) {
    throw new Error(`HTTP_${valRes.status}`);
  }
  if (!valRes.ok) {
    throw new Error(`Không đọc được dòng tiêu đề tab "${resolvedTab}" (HTTP ${valRes.status}).`);
  }

  const valJson = (await valRes.json()) as { values?: string[][] };
  const rows = valJson.values ?? [];
  const headerIdx = rows.findIndex((row) =>
    row.some((c) => {
      const h = normalizeHeaderCell(c);
      return (
        h.includes('mã khoản chi') ||
        h.includes('mã khoản') ||
        h.includes('vốn gốc') ||
        h.includes('nhà cung cấp')
      );
    }),
  );

  if (headerIdx === -1) return null;
  return {
    tabName: resolvedTab,
    headers: rows[headerIdx].map((c) => String(c ?? '')),
    headerRowIndex1Based: headerIdx + 1,
  };
}

async function appendValuesToSheet(params: {
  spreadsheetId: string;
  tabName: string;
  rowValues: string[];
  accessToken: string;
}): Promise<{ updatedRange?: string }> {
  const safeTab = params.tabName.replace(/'/g, "''");
  const range = encodeURIComponent(`'${safeTab}'!A1`);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    params.spreadsheetId,
  )}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      majorDimension: 'ROWS',
      values: [params.rowValues],
    }),
  });

  if (res.status === 401 || res.status === 403) {
    throw new Error(`HTTP_${res.status}`);
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Ghi dòng sang Google Sheets thất bại (HTTP ${res.status}): ${errText.slice(0, 160)}`);
  }

  const json = (await res.json()) as { updates?: { updatedRange?: string } };
  return { updatedRange: json.updates?.updatedRange };
}

export async function appendExpenseRowToGoogleSheet(params: {
  workspace: WorkspaceConfig;
  record: ExpenseRecord;
  entities: LegalEntity[];
  accessToken: string | null;
}): Promise<SheetAppendResult> {
  const { workspace, record, entities, accessToken } = params;
  const preferredTabName = workspace.sheetTabNames?.expenses || 'Chi phí';
  const fallbackTsv = buildExpenseSheetRowForHeaders([], record, entities).tsvLine;

  const spreadsheetId = resolveTargetSpreadsheetId(workspace, 'expense');
  if (!spreadsheetId) {
    return {
      pushed: false,
      status: 'no_sheet_url',
      message: 'Chưa cấu hình đường dẫn Google Sheets nguồn. Dữ liệu đã lưu trên web; bạn có thể sao chép dòng TSV để dán vào Sheet.',
      tabName: preferredTabName,
      mappedColumns: [],
      tsvLine: fallbackTsv,
    };
  }

  if (!accessToken) {
    return {
      pushed: false,
      status: 'no_token',
      message: 'Chưa có phiên đăng nhập Google để ghi sang Sheets. Dữ liệu đã lưu trên web; hãy đăng nhập Google hoặc sao chép dòng TSV.',
      tabName: preferredTabName,
      mappedColumns: [],
      tsvLine: fallbackTsv,
    };
  }

  try {
    const headerInfo = await fetchTabHeaderRow({
      spreadsheetId,
      preferredTabName,
      fallbackKeywords: ['chi phí', 'chi phi', 'expense'],
      accessToken,
    });

    if (!headerInfo) {
      return {
        pushed: false,
        status: 'tab_not_found',
        message: `Không tìm thấy tab "${preferredTabName}" hoặc dòng tiêu đề "Mã khoản chi" trên Google Sheets. Dữ liệu vẫn đã được lưu an toàn trên web.`,
        tabName: preferredTabName,
        mappedColumns: [],
        tsvLine: fallbackTsv,
      };
    }

    const mapped = buildExpenseSheetRowForHeaders(headerInfo.headers, record, entities);
    const appended = await appendValuesToSheet({
      spreadsheetId,
      tabName: headerInfo.tabName,
      rowValues: mapped.rowValues,
      accessToken,
    });

    return {
      pushed: true,
      status: 'pushed',
      message: `Đã nối thêm 1 dòng vào tab "${headerInfo.tabName}" (${mapped.mappedColumns.length} cột khớp chuẩn, giữ nguyên cấu trúc Sheet).`,
      tabName: headerInfo.tabName,
      mappedColumns: mapped.mappedColumns,
      updatedRange: appended.updatedRange,
      tsvLine: mapped.tsvLine,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === 'HTTP_401' || msg === 'HTTP_403') {
      return {
        pushed: false,
        status: 'permission_denied',
        message: 'Tài khoản Google hiện tại chưa có quyền Chỉnh sửa (Editor) trên file Google Sheets hoặc phiên token đã hết hạn. Dữ liệu đã lưu trên web; bạn có thể sao chép dòng TSV.',
        tabName: preferredTabName,
        mappedColumns: [],
        tsvLine: fallbackTsv,
      };
    }
    return {
      pushed: false,
      status: 'error',
      message: `${msg} Dữ liệu vẫn đã được lưu an toàn trên web.`,
      tabName: preferredTabName,
      mappedColumns: [],
      tsvLine: fallbackTsv,
    };
  }
}

export async function appendInvestmentRowToGoogleSheet(params: {
  workspace: WorkspaceConfig;
  record: InvestmentRecord;
  entities: LegalEntity[];
  accessToken: string | null;
}): Promise<SheetAppendResult> {
  const { workspace, record, entities, accessToken } = params;
  const preferredTabName = workspace.sheetTabNames?.investments || 'Đầu tư tài chính';
  const fallbackTsv = buildInvestmentSheetRowForHeaders([], record, entities).tsvLine;

  const spreadsheetId = resolveTargetSpreadsheetId(workspace, 'investment');
  if (!spreadsheetId) {
    return {
      pushed: false,
      status: 'no_sheet_url',
      message: 'Chưa cấu hình đường dẫn Google Sheets nguồn. Dữ liệu đã lưu trên web; bạn có thể sao chép dòng TSV để dán vào Sheet.',
      tabName: preferredTabName,
      mappedColumns: [],
      tsvLine: fallbackTsv,
    };
  }

  if (!accessToken) {
    return {
      pushed: false,
      status: 'no_token',
      message: 'Chưa có phiên đăng nhập Google để ghi sang Sheets. Dữ liệu đã lưu trên web; hãy đăng nhập Google hoặc sao chép dòng TSV.',
      tabName: preferredTabName,
      mappedColumns: [],
      tsvLine: fallbackTsv,
    };
  }

  try {
    const headerInfo = await fetchTabHeaderRow({
      spreadsheetId,
      preferredTabName,
      fallbackKeywords: ['đầu tư', 'dau tu', 'investment'],
      accessToken,
    });

    if (!headerInfo) {
      return {
        pushed: false,
        status: 'tab_not_found',
        message: `Không tìm thấy tab "${preferredTabName}" hoặc dòng tiêu đề "Vốn gốc" trên Google Sheets. Dữ liệu vẫn đã được lưu an toàn trên web.`,
        tabName: preferredTabName,
        mappedColumns: [],
        tsvLine: fallbackTsv,
      };
    }

    const mapped = buildInvestmentSheetRowForHeaders(headerInfo.headers, record, entities);
    const appended = await appendValuesToSheet({
      spreadsheetId,
      tabName: headerInfo.tabName,
      rowValues: mapped.rowValues,
      accessToken,
    });

    return {
      pushed: true,
      status: 'pushed',
      message: `Đã nối thêm 1 dòng vào tab "${headerInfo.tabName}" (${mapped.mappedColumns.length} cột khớp chuẩn, giữ nguyên cấu trúc Sheet).`,
      tabName: headerInfo.tabName,
      mappedColumns: mapped.mappedColumns,
      updatedRange: appended.updatedRange,
      tsvLine: mapped.tsvLine,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === 'HTTP_401' || msg === 'HTTP_403') {
      return {
        pushed: false,
        status: 'permission_denied',
        message: 'Tài khoản Google hiện tại chưa có quyền Chỉnh sửa (Editor) trên file Google Sheets hoặc phiên token đã hết hạn. Dữ liệu đã lưu trên web; bạn có thể sao chép dòng TSV.',
        tabName: preferredTabName,
        mappedColumns: [],
        tsvLine: fallbackTsv,
      };
    }
    return {
      pushed: false,
      status: 'error',
      message: `${msg} Dữ liệu vẫn đã được lưu an toàn trên web.`,
      tabName: preferredTabName,
      mappedColumns: [],
      tsvLine: fallbackTsv,
    };
  }
}
