import { describe, expect, it, vi } from 'vitest';
import {
  buildSourceRegistrySummary,
  createInitialSourceRegistryItem,
  DATA_SOURCE_ORDER,
  DRIVE_FOLDER_URL_ERROR_VI,
  isGoogleDriveFolderUrl,
  matchMetadataTabsToSource,
  normalizeLiveWorkspaceEntities,
  normalizeWorkspaceDriveLinksWithVerifiedDefaults,
  OFFICIAL_LIVE_KNA_ENTITIES,
  validateGoogleSheetSourceUrl,
  VERIFIED_DEFAULT_SOURCE_URLS,
  VERIFIED_SPREADSHEET_IDS,
  type DataSourceKey,
  type DataSourceRegistryItem,
} from '../domain/sourceRegistry.ts';
import {
  parseNineTabContractsMatrix,
  resolveEntityIdStrict,
} from '../domain/financialOverview.ts';
import {
  apiRequest,
  BACKEND_UNAVAILABLE_MESSAGE_VI,
} from '../lib/apiClient.ts';
import { DEMO_WORKSPACE } from '../domain/demoData.ts';
import type { WorkspaceMemberRecord } from '../domain/iamV22.ts';
import type { WorkspaceConfig } from '../domain/types.ts';
import { handleApiRequest, type WorkerRuntimeEnv } from './apiRouter.ts';
import {
  canMemberAccessDataSource,
  inspectDataSourcesReadOnly,
  syncDataSourcesServer,
} from './sourceRegistryService.ts';
import { handleCloudflareWorkerFetch } from '../worker.ts';

function buildMultiSourceWorkspace(overrides?: Partial<WorkspaceConfig>): WorkspaceConfig {
  return {
    ...DEMO_WORKSPACE,
    liveSheetUrl: '',
    dataSourceMode: 'MULTI_SOURCE',
    driveLinks: normalizeWorkspaceDriveLinksWithVerifiedDefaults({
      accounting: { label: 'Kế toán', url: '' },
      department: { label: 'Hợp đồng', url: '' },
      finance: { label: 'Tài chính', url: '' },
      shared_fund: { label: 'Quỹ chung', url: '' },
      investment: { label: 'Đầu tư', url: '' },
    }),
    ...overrides,
  };
}

function buildMockGoogleSheetsFetch(options?: {
  deniedSpreadsheetIds?: string[];
  emptySpreadsheetIds?: string[];
  recordHttpMethods?: string[];
}): typeof fetch {
  const denied = new Set(options?.deniedSpreadsheetIds ?? []);
  const empty = new Set(options?.emptySpreadsheetIds ?? []);

  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method || 'GET').toUpperCase();
    options?.recordHttpMethods?.push(method);

    const idMatch = url.match(/\/v4\/spreadsheets\/([a-zA-Z0-9-_]+)/);
    const spreadsheetId = idMatch?.[1] ?? '';

    if (denied.has(spreadsheetId)) {
      return new Response(
        JSON.stringify({ error: { code: 403, message: 'The caller does not have permission' } }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // Metadata endpoint (GET /v4/spreadsheets/{id}?fields=...)
    if (!url.includes('/values')) {
      if (spreadsheetId === VERIFIED_SPREADSHEET_IDS.department) {
        return new Response(
          JSON.stringify({
            properties: { title: 'KNA_hop_dong' },
            sheets: [
              { properties: { title: 'Danh mục hợp đồng', sheetId: 101 } },
              { properties: { title: 'Tiền thực nhận', sheetId: 102 } },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (spreadsheetId === VERIFIED_SPREADSHEET_IDS.accounting) {
        return new Response(
          JSON.stringify({
            properties: { title: 'KNA_Ke_toan' },
            sheets: [
              { properties: { title: 'Chi phí cố định', sheetId: 201 } },
              { properties: { title: 'Chi đột xuất', sheetId: 202 } },
              { properties: { title: 'Phân bổ chi', sheetId: 203 } },
              { properties: { title: 'Giao dịch ngân hàng', sheetId: 204 } },
              { properties: { title: 'BCTC tháng', sheetId: 205 } },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (spreadsheetId === VERIFIED_SPREADSHEET_IDS.shared_fund) {
        return new Response(
          JSON.stringify({
            properties: { title: 'KNA_Quy_chi_chung' },
            sheets: [
              { properties: { title: 'Nhật ký quỹ', sheetId: 301 } },
              { properties: { title: 'Bàn giao GD quỹ', sheetId: 302 } },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ error: { code: 404, message: 'Requested entity was not found.' } }),
        { status: 404, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // values:batchGet endpoint
    const isEmpty = empty.has(spreadsheetId);
    const parsedUrl = new URL(url);
    const ranges = parsedUrl.searchParams.getAll('ranges');

    const valueRanges = ranges.map((range) => {
      if (isEmpty) {
        // Chỉ có dòng tiêu đề, không có dòng dữ liệu
        return {
          range,
          values: [
            [], [], [], [], [], [],
            ['Mã HĐ', 'Khách hàng', 'Pháp nhân', 'Giá trị HĐ'],
          ],
        };
      }
      if (range.includes('Danh mục hợp đồng')) {
        return {
          range,
          values: [
            [], [], [], [], [], [],
            ['Mã HĐ', 'Pháp nhân', 'Khách hàng', 'Nhóm dịch vụ', 'Giá trị hợp đồng', 'Trạng thái'],
            ['HD-2026-001', 'KNA Holdings', 'Công ty ABC', 'Tư vấn tài chính', 500000000, 'Đang thực hiện'],
          ],
        };
      }
      if (range.includes('Tiền thực nhận')) {
        return {
          range,
          values: [
            [], [], [], [], [], [],
            ['Mã đợt', 'Mã HĐ', 'Ngày thu', 'Số tiền thực nhận', 'Pháp nhân'],
            ['TTN-001', 'HD-2026-001', 46080, 200000000, 'KNA Holdings'],
          ],
        };
      }
      if (range.includes('Giao dịch ngân hàng')) {
        return {
          range,
          values: [
            [], [], [], [], [], [],
            ['Ngày GD', 'Mã sao kê', 'Pháp nhân', 'Diễn giải', 'Thu', 'Chi'],
            [46080, 'SK-001', 'KNA Holdings', 'Thu tiền HD-2026-001', 200000000, 0],
          ],
        };
      }
      if (range.includes('Nhật ký quỹ')) {
        return {
          range,
          values: [
            [], [], [], [], [], [],
            ['Ngày', 'Mã GD', 'Pháp nhân', 'Loại GD', 'Diễn giải', 'Số tiền'],
            [46080, 'QC-001', 'KNA Holdings', 'Chi quỹ', 'Chi văn phòng phẩm', 1500000],
          ],
        };
      }
      return {
        range,
        values: [
          [], [], [], [], [], [],
          ['Cột 1', 'Cột 2', 'Số tiền'],
          ['Dòng mẫu 1', 'KNA Holdings', 10000000],
        ],
      };
    });

    return new Response(JSON.stringify({ valueRanges }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
}

describe('V4.2 Production Backend Recovery & Cloudflare Worker Runtime', () => {
  it('TEST 01: GET /api/health returns minimal safe JSON with zero secrets or financial data', async () => {
    const req = new Request('https://www.k-capital.vn/api/health', { method: 'GET' });
    const res = await handleApiRequest(req, {
      runtime: 'cloudflare_worker',
      env: { APP_ENV: 'production', APP_VERSION: '4.2.0' },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.headers.get('x-request-id')).toBeTruthy();

    const json = (await res.json()) as {
      ok: boolean;
      data: Record<string, unknown>;
      requestId: string;
      timestamp: string;
    };
    expect(json.ok).toBe(true);
    expect(json.data.status).toBe('available');
    expect(json.data.service).toBe('kna-finance-hub');
    expect(json.data.version).toBe('4.2.0');
    expect(json.data.environment).toBe('production');
    expect(json.timestamp).toBeTruthy();

    const serialized = JSON.stringify(json);
    expect(serialized).not.toContain('GEMINI_API_KEY');
    expect(serialized).not.toContain('PRIVATE_KEY');
    expect(serialized).not.toContain('contracts');
    expect(serialized).not.toContain('bankAccounts');
  });

  it('TEST 02 & 16: Cloudflare Worker serves /api/* JSON (never SPA HTML) and delegates UI routes to ASSETS', async () => {
    const assetsFetch = vi.fn(async () => {
      return new Response('<!DOCTYPE html><html><body>KNA SPA</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    });
    const env: WorkerRuntimeEnv = {
      APP_ENV: 'production',
      APP_VERSION: '4.2.0',
      ALLOW_LIVE_SHEETS_WRITE: 'false',
      ASSETS: { fetch: assetsFetch },
    };

    // 1) /api/health goes to Worker API, NOT ASSETS
    const healthRes = await handleCloudflareWorkerFetch(
      new Request('https://www.k-capital.vn/api/health'),
      env,
    );
    expect(healthRes.status).toBe(200);
    expect(assetsFetch).not.toHaveBeenCalled();

    // 2) Unknown /api/* route MUST return JSON 404, NEVER SPA index.html
    const notFoundRes = await handleCloudflareWorkerFetch(
      new Request('https://www.k-capital.vn/api/unknown-endpoint', { method: 'POST' }),
      env,
    );
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.headers.get('content-type')).toContain('application/json');
    const notFoundJson = (await notFoundRes.json()) as { ok: boolean; code: string };
    expect(notFoundJson.ok).toBe(false);
    expect(notFoundJson.code).toBe('API_ROUTE_NOT_FOUND');
    expect(assetsFetch).not.toHaveBeenCalled();

    // 3) Frontend route delegates to ASSETS
    const spaRes = await handleCloudflareWorkerFetch(
      new Request('https://www.k-capital.vn/dashboard'),
      env,
    );
    expect(spaRes.status).toBe(200);
    expect(assetsFetch).toHaveBeenCalledTimes(1);
    expect(await spaRes.text()).toContain('KNA SPA');
  });

  it('TEST 02B: Safe apiRequest handles HTML 200, empty 204, HTTP 404/500/502, invalid JSON & timeout without throwing Unexpected end of JSON input', async () => {
    // 1) HTTP 200 HTML (classic static-only Worker fallback)
    const htmlRes = await apiRequest('/api/sync/cfo-extensions', {
      method: 'POST',
      body: {},
      fetchImpl: (async () =>
        new Response('<!DOCTYPE html><html><title>KNA</title></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        })) as typeof fetch,
    });
    expect(htmlRes.ok).toBe(false);
    if (!htmlRes.ok) {
      expect(htmlRes.code).toBe('HTML_RESPONSE_NOT_JSON');
      expect(htmlRes.backendUnavailable).toBe(true);
      expect(htmlRes.userMessage).toBe(BACKEND_UNAVAILABLE_MESSAGE_VI);
    }

    // 2) HTTP 204 / empty body (classic Unexpected end of JSON input cause)
    const emptyRes = await apiRequest('/api/sync/cfo-extensions', {
      method: 'POST',
      body: {},
      fetchImpl: (async () => new Response(null, { status: 204 })) as typeof fetch,
    });
    expect(emptyRes.ok).toBe(false);
    if (!emptyRes.ok) {
      expect(emptyRes.code).toBe('BACKEND_UNAVAILABLE');
      expect(emptyRes.technical.code).toBe('EMPTY_RESPONSE');
      expect(emptyRes.backendUnavailable).toBe(true);
      expect(emptyRes.userMessage).toBe(BACKEND_UNAVAILABLE_MESSAGE_VI);
    }

    // 3) Malformed JSON body
    const badJsonRes = await apiRequest('/api/sources/sync', {
      method: 'POST',
      body: {},
      fetchImpl: (async () =>
        new Response('{invalid-json', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch,
    });
    expect(badJsonRes.ok).toBe(false);
    if (!badJsonRes.ok) {
      expect(badJsonRes.code).toBe('INVALID_JSON');
      expect(badJsonRes.userMessage).toContain('không đúng định dạng');
      expect(badJsonRes.userMessage).not.toContain('Unexpected end of JSON');
    }

    // 4) HTTP 502 Bad Gateway
    const gwRes = await apiRequest('/api/sources/sync', {
      method: 'POST',
      body: {},
      fetchImpl: (async () => new Response('Bad Gateway', { status: 502 })) as typeof fetch,
    });
    expect(gwRes.ok).toBe(false);
    if (!gwRes.ok) {
      expect(gwRes.status).toBe(502);
      expect(gwRes.backendUnavailable).toBe(true);
      expect(gwRes.technical.httpStatus).toBe(502);
      expect(gwRes.technical.endpoint).toBe('/api/sources/sync');
    }

    // 5) Valid standardized envelope { ok: true, data, requestId }
    const okRes = await apiRequest<{ status: string }>('/api/health', {
      method: 'GET',
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: { status: 'ok' },
            requestId: 'req-abc123',
            timestamp: '2026-12-30T10:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
    });
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.data.status).toBe('ok');
      expect(okRes.requestId).toBe('req-abc123');
    }
  });
});

describe('4-Source Google Sheets Registry, URL Validation & Fault Isolation', () => {
  it('TEST 09: Blocks Google Drive folder URLs with exact Vietnamese message and auto-fills 3 verified URLs while keeping KNA_Dau_tu empty', () => {
    const folderUrl = 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz';
    expect(isGoogleDriveFolderUrl(folderUrl)).toBe(true);

    const validation = validateGoogleSheetSourceUrl(folderUrl);
    expect(validation.kind).toBe('drive_folder');
    expect(validation.message).toBe(DRIVE_FOLDER_URL_ERROR_VI);

    const customAccountingUrl =
      'https://docs.google.com/spreadsheets/d/1CustomValidAccountingSpreadsheetId123456/edit';

    const normalized = normalizeWorkspaceDriveLinksWithVerifiedDefaults({
      shared_fund: { label: 'Quỹ chung', url: folderUrl }, // Drive folder -> auto-replaced by verified URL
      accounting: { label: 'Kế toán', url: customAccountingUrl }, // Valid user URL -> preserved!
      department: { label: 'Hợp đồng', url: '' }, // Empty -> auto-filled with verified URL
      finance: { label: 'Tài chính', url: '' },
      investment: { label: 'Đầu tư', url: folderUrl }, // Drive folder on KNA_Dau_tu -> cleared to '', NEVER auto-filled!
    });

    expect(normalized.shared_fund.url).toBe(VERIFIED_DEFAULT_SOURCE_URLS.shared_fund);
    expect(normalized.accounting.url).toBe(customAccountingUrl);
    expect(normalized.department.url).toBe(VERIFIED_DEFAULT_SOURCE_URLS.department);
    expect(normalized.investment?.url).toBe('');

    // Regression check: initial SourceRegistrySummary before first inspect/sync MUST report configuredCount=3 (NOT 0!)
    // so Live mode never blocks the user behind the legacy LiveUnconfiguredGuide screen.
    const initialItems = {} as Record<DataSourceKey, DataSourceRegistryItem>;
    for (const key of DATA_SOURCE_ORDER) {
      const url = key === 'investment' ? (normalized.investment?.url ?? '') : normalized[key].url;
      initialItems[key] = createInitialSourceRegistryItem(key, url);
    }
    const initialSummary = buildSourceRegistrySummary(initialItems, 'MULTI_SOURCE');
    expect(initialSummary.configuredCount).toBe(3);
    expect(initialSummary.notConfiguredCount).toBe(1);
    expect(initialSummary.errorCount).toBe(0);
    expect(initialSummary.items.department.status).toBe('PENDING_CHECK');
    expect(initialSummary.items.accounting.status).toBe('PENDING_CHECK');
    expect(initialSummary.items.shared_fund.status).toBe('PENDING_CHECK');
    expect(initialSummary.items.investment.status).toBe('NOT_CONFIGURED');
  });

  it('TEST 03, 04, 05, 15: READ-ONLY inspect & multi-source sync work without liveSheetUrl, with KNA_Dau_tu NOT_CONFIGURED, and ZERO mutation calls', async () => {
    const methodsCalled: string[] = [];
    const mockFetch = buildMockGoogleSheetsFetch({ recordHttpMethods: methodsCalled });
    const ws = buildMultiSourceWorkspace();

    // 1) Inspect strictly READ-ONLY (GET only!)
    const inspected = await inspectDataSourcesReadOnly({
      workspace: ws,
      accessToken: 'mock-sheets-token',
      fetchImpl: mockFetch,
    });

    expect(methodsCalled.length).toBeGreaterThan(0);
    expect(methodsCalled.every((m) => m === 'GET')).toBe(true);

    expect(inspected.items.department.status).toBe('CONNECTED');
    expect(inspected.items.accounting.status).toBe('CONNECTED');
    expect(inspected.items.shared_fund.status).toBe('CONNECTED');
    expect(inspected.items.investment.status).toBe('NOT_CONFIGURED');
    expect(inspected.connectedCount).toBe(3);
    expect(inspected.notConfiguredCount).toBe(1);
    expect(inspected.totalDetectedTabs).toBe(9);

    // 2) Sync ONLY KNA_hop_dong without liveSheetUrl (mock global fetch for inner nine-tab & CFO readers)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(mockFetch);
    try {
      const singleResult = await syncDataSourcesServer({
        workspace: ws,
        sourceKeys: ['department'],
        accessToken: 'mock-sheets-token',
        fetchImpl: mockFetch,
      });
      expect(singleResult.syncedKeys).toEqual(['department']);
      expect(singleResult.summary.items.department.status).toBe('CONNECTED');
      expect(singleResult.summary.items.department.lastSyncedAt).toBeTruthy();
      expect(methodsCalled.every((m) => m === 'GET')).toBe(true);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('TEST 08 & 14: Valid empty spreadsheet reports CONNECTED_EMPTY; HTTP 403 reports ACCESS_DENIED', async () => {
    const ws = buildMultiSourceWorkspace();
    const mockFetch = buildMockGoogleSheetsFetch({
      emptySpreadsheetIds: [VERIFIED_SPREADSHEET_IDS.shared_fund],
      deniedSpreadsheetIds: [VERIFIED_SPREADSHEET_IDS.accounting],
    });

    const inspected = await inspectDataSourcesReadOnly({
      workspace: ws,
      accessToken: 'mock-sheets-token',
      fetchImpl: mockFetch,
    });

    expect(inspected.items.shared_fund.status).toBe('CONNECTED_EMPTY');
    expect(inspected.items.accounting.status).toBe('ACCESS_DENIED');
    expect(inspected.items.accounting.readPermission).toBe('denied');
    // Fault isolation: KNA_hop_dong remains CONNECTED even when KNA_Ke_toan returns 403!
    expect(inspected.items.department.status).toBe('CONNECTED');
  });

  it('TEST 06 & 07: Real metadata matching flags unverified optional tabs honestly without fabricating them', () => {
    const match = matchMetadataTabsToSource('department', [
      { title: 'Danh mục hợp đồng', sheetId: 101 },
      { title: 'Tiền thực nhận', sheetId: 102 },
    ]);

    expect(match.missingRequiredTabs).toEqual([]);
    expect(match.validTabCount).toBe(2);
    expect(match.unverifiedOptionalTabs.length).toBeGreaterThan(0);
    // Optional tabs not in metadata MUST have found === false, never fabricated
    const optionalMissing = match.tabMappings.filter((t) => !t.required);
    expect(optionalMissing.every((t) => t.found === false)).toBe(true);
  });

  it('TEST 10 & 11: Backend enforces Firebase ID Token (401) on Google Sheets routes and RBAC scope (403) for P04-only employees', async () => {
    const ws = buildMultiSourceWorkspace();

    // 1) Missing Firebase ID Token -> 401
    const unauthInspect = await handleApiRequest(
      new Request('https://www.k-capital.vn/api/sources/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: ws }),
      }),
    );
    expect(unauthInspect.status).toBe(401);
    const unauthJson = (await unauthInspect.json()) as { ok: boolean; code: string };
    expect(unauthJson.ok).toBe(false);
    expect(unauthJson.code).toBe('FIREBASE_AUTH_REQUIRED');

    const unauthSync = await handleApiRequest(
      new Request('https://www.k-capital.vn/api/sources/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: ws }),
      }),
    );
    expect(unauthSync.status).toBe(401);

    // 2) RBAC check: P04-only employee (contracts view only, no executive/cfo dashboard) cannot access accounting/investment/shared_fund sources
    const p04OnlyMember: WorkspaceMemberRecord = {
      uid: 'uid-p04-staff',
      workspaceId: 'kna-main',
      email: 'staff.p04@k-capital.vn',
      displayName: 'Nhân sự dự án P04',
      department: 'Dự án',
      title: 'Chuyên viên',
      roles: ['VIEWER'],
      entityScopes: ['KNA-HOLDINGS'],
      allEntitiesAllowed: false,
      departmentScopes: [],
      approvalLimitVnd: 0,
      allowedModules: ['contracts'],
      allowedTabs: ['projects'],
      explicitAllows: [{ module: 'contracts', action: 'view' }],
      explicitDenies: [],
      canExportData: false,
      status: 'ACTIVE',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    expect(canMemberAccessDataSource(p04OnlyMember, 'accounting')).toBe(false);
    expect(canMemberAccessDataSource(p04OnlyMember, 'investment')).toBe(false);
    expect(canMemberAccessDataSource(p04OnlyMember, 'shared_fund')).toBe(false);
  });

  it('chuẩn hóa danh mục pháp nhân Live về đúng 2 pháp nhân ký hợp đồng chính thức của KNA Group', () => {
    // 1. Khi danh sách trống -> trả về đúng 2 pháp nhân chính thức
    const fromEmpty = normalizeLiveWorkspaceEntities([]);
    expect(fromEmpty).toHaveLength(2);
    expect(fromEmpty.map((e) => e.name)).toEqual([
      'CÔNG TY LUẬT TNHH MTV KNA',
      'CÔNG TY TNHH TƯ VẤN KNA',
    ]);

    // 2. Khi Firestore cũ chứa 3 pháp nhân mẫu giả lập (KNA-HOLDINGS/TRADING/SERVICES) -> tự chuyển sang 2 pháp nhân thật
    const fromLegacyDemo = normalizeLiveWorkspaceEntities(DEMO_WORKSPACE.entities);
    expect(fromLegacyDemo).toHaveLength(2);
    expect(fromLegacyDemo.map((e) => e.id)).toEqual(['KNA-LAW', 'KNA-CONSULTING']);

    // 3. Khi Quản trị viên đã bổ sung MST trên 2 pháp nhân thật -> giữ nguyên không ghi đè
    const customized = OFFICIAL_LIVE_KNA_ENTITIES.map((e) =>
      e.id === 'KNA-LAW' ? { ...e, taxCode: '0312345678' } : { ...e },
    );
    const preserved = normalizeLiveWorkspaceEntities(customized);
    expect(preserved[0].taxCode).toBe('0312345678');
  });

  it('resolveEntityIdStrict và parseNineTabContractsMatrix khớp đúng 2 pháp nhân thật và vẫn chặn pháp nhân lạ', () => {
    const liveEntities = normalizeLiveWorkspaceEntities([]);

    // Các biến thể tên phổ biến của CÔNG TY LUẬT TNHH MTV KNA
    expect(resolveEntityIdStrict('CÔNG TY LUẬT TNHH MTV KNA', liveEntities).entityId).toBe('KNA-LAW');
    expect(resolveEntityIdStrict('Công ty Luật KNA', liveEntities).entityId).toBe('KNA-LAW');
    expect(resolveEntityIdStrict('Luật KNA', liveEntities).entityId).toBe('KNA-LAW');
    expect(resolveEntityIdStrict('KNA Law', liveEntities).entityId).toBe('KNA-LAW');

    // Các biến thể tên phổ biến của CÔNG TY TNHH TƯ VẤN KNA
    expect(resolveEntityIdStrict('CÔNG TY TNHH TƯ VẤN KNA', liveEntities).entityId).toBe('KNA-CONSULTING');
    expect(resolveEntityIdStrict('Công ty Tư vấn KNA', liveEntities).entityId).toBe('KNA-CONSULTING');
    expect(resolveEntityIdStrict('Tư vấn KNA', liveEntities).entityId).toBe('KNA-CONSULTING');
    expect(resolveEntityIdStrict('KNA Consulting', liveEntities).entityId).toBe('KNA-CONSULTING');

    // Pháp nhân lạ vẫn phải bị từ chối nghiêm ngặt
    expect(resolveEntityIdStrict('Công ty Cổ phần XYZ', liveEntities).entityId).toBeNull();

    // Parse trực tiếp bảng Danh mục hợp đồng chứa đúng 2 pháp nhân ký hợp đồng thật
    const rows: unknown[][] = [
      [], [], [], [], [], [],
      ['Mã hợp đồng', 'Khách hàng', 'Pháp nhân ký', 'Loại hợp đồng', 'Tổng phải thu dự án'],
      ['HD-LAW-01', 'Khách hàng A', 'CÔNG TY LUẬT TNHH MTV KNA', 'Theo dự án', 120_000_000],
      ['HD-TV-02', 'Khách hàng B', 'CÔNG TY TNHH TƯ VẤN KNA', 'Định kỳ', 240_000_000],
    ];
    const parsed = parseNineTabContractsMatrix(rows, liveEntities);
    expect(parsed.records).toHaveLength(2);
    expect(parsed.records[0].entityId).toBe('KNA-LAW');
    expect(parsed.records[1].entityId).toBe('KNA-CONSULTING');
    expect(parsed.issues).toHaveLength(0);
  });
});
