// ============================================================================
// KNA FINANCE HUB V4.2 — SERVER-SIDE 4-SOURCE GOOGLE SHEETS REGISTRY SERVICE
// - Kiểm tra kết nối 100% READ-ONLY (chỉ dùng GET metadata + lấy mẫu dòng)
// - Không bao giờ tự ghi KNA_ROW_ID, không sửa công thức, không ghi đè file nguồn
// - Đồng bộ độc lập từng nguồn (1 nguồn lỗi không xóa dữ liệu các nguồn khác)
// - Chỉ đọc các URL đã được Admin cấu hình trong workspace.driveLinks
// ============================================================================

import type { CfoSheetExtensionBundle, CfoSourceFileKey } from '../domain/cfoExtensions.ts';
import type { NineTabReadOnlyBundle } from '../domain/financialOverview.ts';
import type { WorkspaceMemberRecord } from '../domain/iamV22.ts';
import {
  buildSourceRegistrySummary,
  createInitialSourceRegistryItem,
  DATA_SOURCE_CATALOG,
  DATA_SOURCE_ORDER,
  matchMetadataTabsToSource,
  OFFICIAL_LIVE_KNA_ENTITIES,
  validateGoogleSheetSourceUrl,
  type DataSourceConnectionStatus,
  type DataSourceKey,
  type DataSourceMode,
  type DataSourceRegistryItem,
  type SourceMetadataTab,
  type SourceRegistrySummary,
} from '../domain/sourceRegistry.ts';
import { fetchWithRetryBackoff } from '../domain/syncReliability.ts';
import type { WorkspaceConfig } from '../domain/types.ts';
import { fetchCfoExtensionsFromGoogleSheets } from '../lib/cfoSheetsParser.ts';
import { fetchNineTabFinancialOverviewReadOnly } from '../lib/financialOverviewSheetsReader.ts';
import {
  filterNineTabBundleByMemberScope,
  hasServerCommonFundReadAccess,
  hasServerCustomerReceiptsReadAccess,
  hasServerFinancialReadAccess,
  hasServerInvestmentReadAccess,
} from './authMiddleware.ts';

interface GoogleSpreadsheetMetadataApiResponse {
  properties?: { title?: string };
  sheets?: Array<{
    properties?: {
      title?: string;
      sheetId?: number;
      gridProperties?: { rowCount?: number };
    };
  }>;
}

interface GoogleBatchGetApiResponse {
  valueRanges?: Array<{
    range?: string;
    values?: unknown[][];
  }>;
}

function quoteA1SheetTitle(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

function resolveConfiguredUrlForSource(
  workspace: WorkspaceConfig,
  key: DataSourceKey,
): string {
  if (!workspace?.driveLinks) return '';
  if (key === 'investment') {
    return (workspace.driveLinks.investment?.url ?? '').trim();
  }
  return (workspace.driveLinks[key]?.url ?? '').trim();
}

export function canMemberAccessDataSource(
  member: WorkspaceMemberRecord | null | undefined,
  key: DataSourceKey,
): boolean {
  if (!member) return true;
  if (key === 'shared_fund') return hasServerCommonFundReadAccess(member);
  if (key === 'investment') return hasServerInvestmentReadAccess(member);
  if (key === 'department') return hasServerCustomerReceiptsReadAccess(member);
  return hasServerFinancialReadAccess(member);
}

function countNonEmptyDataRows(values: unknown[][], headerRowHint: number): number {
  if (!Array.isArray(values) || values.length === 0) return 0;
  // Hỗ trợ cả tab chuẩn hóa có header tại hàng 7 (index 6) lẫn BCTC tháng / Dashboard có header tại hàng 1 (index 0).
  const startIdx =
    headerRowHint >= 7 && values.length >= 7
      ? 7
      : Math.min(1, values.length);
  let count = 0;
  for (let i = startIdx; i < values.length; i += 1) {
    const row = values[i];
    if (!Array.isArray(row)) continue;
    const hasContent = row.some((cell) => {
      if (cell === null || cell === undefined) return false;
      const str = String(cell).trim();
      return str.length > 0 && str !== '0';
    });
    if (hasContent) count += 1;
  }
  return count;
}

async function fetchSingleSourceMetadataReadOnly(params: {
  key: DataSourceKey;
  url: string;
  accessToken: string;
  nowISO: string;
  previousItem?: DataSourceRegistryItem | null;
  fetchImpl?: typeof fetch;
}): Promise<DataSourceRegistryItem> {
  const { key, url, accessToken, nowISO, previousItem, fetchImpl } = params;
  const catalog = DATA_SOURCE_CATALOG[key];
  const base = createInitialSourceRegistryItem(key, url);
  base.lastCheckedAt = nowISO;
  base.lastSyncedAt = previousItem?.lastSyncedAt ?? null;

  const validation = validateGoogleSheetSourceUrl(url);
  if (validation.kind === 'empty') {
    base.status = 'NOT_CONFIGURED';
    base.readPermission = 'not_configured';
    base.writePermission = catalog.accessMode === 'READ_ONLY' ? 'not_applicable' : 'not_configured';
    base.lastError = null;
    return base;
  }

  if (validation.kind === 'drive_folder' || validation.kind === 'invalid' || !validation.spreadsheetId) {
    base.status = 'INVALID_URL';
    base.readPermission = 'unknown';
    base.lastError = validation.message;
    base.technicalError = {
      endpoint: '/api/sources/inspect',
      httpStatus: 400,
      code: validation.kind === 'drive_folder' ? 'DRIVE_FOLDER_URL_BLOCKED' : 'INVALID_SHEET_URL',
      timestamp: nowISO,
      message: validation.message || 'Đường dẫn Google Sheets không hợp lệ.',
    };
    return base;
  }

  if (!accessToken.trim()) {
    base.status = 'AUTH_REQUIRED';
    base.readPermission = 'unknown';
    base.lastError =
      'Chưa có Google Access Token hoặc Service Account hợp lệ để kiểm tra kết nối nguồn này.';
    base.technicalError = {
      endpoint: '/api/sources/inspect',
      httpStatus: 401,
      code: 'AUTH_REQUIRED',
      timestamp: nowISO,
      message: base.lastError,
    };
    return base;
  }

  const spreadsheetId = validation.spreadsheetId;
  const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId,
  )}?fields=properties.title,sheets.properties(title,sheetId,gridProperties.rowCount)`;

  try {
    const metaRes = fetchImpl
      ? await fetchImpl(metaUrl, {
          method: 'GET',
          headers: { Authorization: `Bearer ${accessToken}` },
        })
      : await fetchWithRetryBackoff(
          metaUrl,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${accessToken}` },
          },
          { maxAttempts: 2 },
        );

    if (!metaRes.ok) {
      let status: DataSourceConnectionStatus = 'SYNC_FAILED';
      let readPermission: DataSourceRegistryItem['readPermission'] = 'unknown';
      let errMsg = `Không thể đọc metadata Google Sheets (HTTP ${metaRes.status}).`;

      if (metaRes.status === 401) {
        status = 'AUTH_REQUIRED';
        readPermission = 'denied';
        errMsg = 'Phiên xác thực Google Sheets đã hết hạn (401). Vui lòng kết nối lại Google Workspace.';
      } else if (metaRes.status === 403) {
        status = 'ACCESS_DENIED';
        readPermission = 'denied';
        errMsg =
          'Tài khoản hoặc Service Account chưa được cấp quyền xem (Viewer) đối với file Google Sheets này (403).';
      } else if (metaRes.status === 404) {
        status = 'SYNC_FAILED';
        readPermission = 'denied';
        errMsg = 'Không tìm thấy file Google Sheets theo đường dẫn đã lưu (404).';
      }

      base.status = status;
      base.readPermission = readPermission;
      base.lastError = errMsg;
      base.technicalError = {
        endpoint: '/api/sources/inspect',
        httpStatus: metaRes.status,
        code: status,
        timestamp: nowISO,
        message: errMsg,
      };
      return base;
    }

    const metaJson = (await metaRes.json()) as GoogleSpreadsheetMetadataApiResponse;
    const spreadsheetTitle = metaJson.properties?.title?.trim() || catalog.sourceId;
    const discoveredTabs: SourceMetadataTab[] = (metaJson.sheets ?? [])
      .map((s) => ({
        title: s.properties?.title?.trim() || '',
        sheetId: typeof s.properties?.sheetId === 'number' ? s.properties.sheetId : 0,
        rowCount: s.properties?.gridProperties?.rowCount,
      }))
      .filter((t) => Boolean(t.title));

    // Đối chiếu lần 1 bằng metadata thực tế
    const initialMatch = matchMetadataTabsToSource(key, discoveredTabs);
    const matchedTabsToSample = initialMatch.tabMappings.filter((m) => m.found && m.matchedTitle);

    const rowCountsByTitle: Record<string, { validRows: number; warningRows: number }> = {};
    let totalSampledRows = 0;

    // Lấy mẫu CHỈ-ĐỌC (GET values:batchGet) để phân biệt CONNECTED vs CONNECTED_EMPTY
    if (matchedTabsToSample.length > 0) {
      const sampleParams = new URLSearchParams();
      sampleParams.set('valueRenderOption', 'UNFORMATTED_VALUE');
      sampleParams.set('dateTimeRenderOption', 'SERIAL_NUMBER');
      for (const tabMatch of matchedTabsToSample) {
        sampleParams.append('ranges', `${quoteA1SheetTitle(tabMatch.matchedTitle!)}!A1:Z40`);
      }
      const sampleUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId,
      )}/values:batchGet?${sampleParams.toString()}`;

      try {
        const sampleRes = fetchImpl
          ? await fetchImpl(sampleUrl, {
              method: 'GET',
              headers: { Authorization: `Bearer ${accessToken}` },
            })
          : await fetchWithRetryBackoff(
              sampleUrl,
              {
                method: 'GET',
                headers: { Authorization: `Bearer ${accessToken}` },
              },
              { maxAttempts: 2 },
            );

        if (sampleRes.ok) {
          const sampleJson = (await sampleRes.json()) as GoogleBatchGetApiResponse;
          const ranges = sampleJson.valueRanges ?? [];
          matchedTabsToSample.forEach((tabMatch, idx) => {
            const spec = catalog.tabMappings.find((s) => s.id === tabMatch.mappingId);
            const values = ranges[idx]?.values ?? [];
            const nonEmpty = countNonEmptyDataRows(values, spec?.headerRowHint ?? 7);
            rowCountsByTitle[tabMatch.matchedTitle!] = {
              validRows: nonEmpty,
              warningRows: 0,
            };
            totalSampledRows += nonEmpty;
          });
        }
      } catch {
        // Không làm hỏng metadata inspect nếu bước lấy mẫu phụ bị timeout
      }
    }

    const finalMatch = matchMetadataTabsToSource(key, discoveredTabs, rowCountsByTitle);
    const requiredSpecs = catalog.tabMappings.filter((m) => m.required);
    const foundRequiredCount = finalMatch.tabMappings.filter((m) => m.required && m.found).length;

    let status: DataSourceConnectionStatus = 'CONNECTED';
    let lastError: string | null = null;

    if (requiredSpecs.length > 0 && foundRequiredCount === 0) {
      status = 'SCHEMA_MISMATCH';
      lastError = `Không tìm thấy tab nghiệp vụ bắt buộc (${finalMatch.missingRequiredTabs.join(', ')}) trong file "${spreadsheetTitle}".`;
    } else if (finalMatch.missingRequiredTabs.length > 0) {
      status = 'PARTIAL_SUCCESS';
      lastError = `Thiếu ${finalMatch.missingRequiredTabs.length} tab bắt buộc: ${finalMatch.missingRequiredTabs.join(', ')}.`;
    } else if (totalSampledRows === 0) {
      status = 'CONNECTED_EMPTY';
      lastError = null;
    } else {
      status = 'CONNECTED';
      lastError = null;
    }

    return {
      ...base,
      spreadsheetId,
      spreadsheetTitle,
      status,
      readPermission: 'granted',
      writePermission: catalog.accessMode === 'READ_ONLY' ? 'not_applicable' : 'available',
      discoveredTabs,
      tabMappings: finalMatch.tabMappings,
      detectedTabCount: discoveredTabs.length,
      validTabCount: finalMatch.validTabCount,
      missingRequiredTabs: finalMatch.missingRequiredTabs,
      unverifiedOptionalTabs: finalMatch.unverifiedOptionalTabs,
      validRowCount: totalSampledRows,
      reviewRowCount: 0,
      lastError,
      technicalError: null,
    };
  } catch (err) {
    const errMsg =
      err instanceof Error
        ? err.message
        : `Lỗi kết nối khi kiểm tra nguồn ${catalog.displayName}.`;
    base.status = 'SYNC_FAILED';
    base.readPermission = 'unknown';
    base.lastError = errMsg;
    base.technicalError = {
      endpoint: '/api/sources/inspect',
      httpStatus: 500,
      code: 'SYNC_FAILED',
      timestamp: nowISO,
      message: errMsg,
    };
    return base;
  }
}

export async function inspectDataSourcesReadOnly(params: {
  workspace: WorkspaceConfig;
  sourceKeys?: DataSourceKey[];
  accessToken: string;
  memberScope?: WorkspaceMemberRecord | null;
  previousItems?: Partial<Record<DataSourceKey, DataSourceRegistryItem>>;
  fetchImpl?: typeof fetch;
}): Promise<SourceRegistrySummary> {
  const { workspace, accessToken, memberScope, previousItems, fetchImpl } = params;
  const nowISO = new Date().toISOString();
  const requestedKeys =
    params.sourceKeys && params.sourceKeys.length > 0
      ? params.sourceKeys.filter((k): k is DataSourceKey => DATA_SOURCE_ORDER.includes(k))
      : [...DATA_SOURCE_ORDER];

  const items = {} as Record<DataSourceKey, DataSourceRegistryItem>;

  await Promise.all(
    DATA_SOURCE_ORDER.map(async (key) => {
      const configuredUrl = resolveConfiguredUrlForSource(workspace, key);
      if (!requestedKeys.includes(key)) {
        items[key] = previousItems?.[key] ?? createInitialSourceRegistryItem(key, configuredUrl);
        return;
      }
      if (memberScope && !canMemberAccessDataSource(memberScope, key)) {
        const denied = createInitialSourceRegistryItem(key, configuredUrl);
        denied.status = 'ACCESS_DENIED';
        denied.readPermission = 'denied';
        denied.lastCheckedAt = nowISO;
        denied.lastError = `Tài khoản không được cấp quyền truy cập nguồn ${DATA_SOURCE_CATALOG[key].displayName}.`;
        items[key] = denied;
        return;
      }
      items[key] = await fetchSingleSourceMetadataReadOnly({
        key,
        url: configuredUrl,
        accessToken,
        nowISO,
        previousItem: previousItems?.[key],
        fetchImpl,
      });
    }),
  );

  const mode: DataSourceMode = workspace.dataSourceMode ?? 'MULTI_SOURCE';
  return buildSourceRegistrySummary(items, mode);
}

export interface MultiSourceSyncServerResult {
  summary: SourceRegistrySummary;
  syncedKeys: DataSourceKey[];
  nineTabBundle: NineTabReadOnlyBundle | null;
  cfoBundle: CfoSheetExtensionBundle | null;
  warnings: string[];
  syncedAt: string;
}

/**
 * Đồng bộ độc lập một hoặc nhiều nguồn trong kiến trúc 4 file Google Sheets (`MULTI_SOURCE`).
 * - Không phụ thuộc `workspace.liveSheetUrl`.
 * - Một nguồn bị lỗi hay chưa cấu hình (như KNA_Dau_tu) không ảnh hưởng các nguồn còn lại.
 * - Tuyệt đối chỉ đọc (READ-ONLY) đối với KNA_hop_dong & KNA_Ke_toan.
 */
export async function syncDataSourcesServer(params: {
  workspace: WorkspaceConfig;
  sourceKeys?: DataSourceKey[];
  accessToken: string;
  memberScope?: WorkspaceMemberRecord | null;
  previousItems?: Partial<Record<DataSourceKey, DataSourceRegistryItem>>;
  fetchImpl?: typeof fetch;
}): Promise<MultiSourceSyncServerResult> {
  const { workspace, accessToken, memberScope, previousItems, fetchImpl } = params;
  const nowISO = new Date().toISOString();
  const requestedKeys =
    params.sourceKeys && params.sourceKeys.length > 0
      ? params.sourceKeys.filter((k): k is DataSourceKey => DATA_SOURCE_ORDER.includes(k))
      : [...DATA_SOURCE_ORDER];

  // Bước 1: Kiểm tra metadata CHỈ-ĐỌC trước cho các nguồn được yêu cầu
  const inspected = await inspectDataSourcesReadOnly({
    workspace,
    sourceKeys: requestedKeys,
    accessToken,
    memberScope,
    previousItems,
    fetchImpl,
  });

  const warnings: string[] = [];
  const items: Record<DataSourceKey, DataSourceRegistryItem> = { ...inspected.items };

  const readableForNineTab = (key: 'department' | 'accounting' | 'shared_fund'): string => {
    if (!requestedKeys.includes(key)) return '';
    const item = items[key];
    if (
      item.status === 'CONNECTED' ||
      item.status === 'CONNECTED_EMPTY' ||
      item.status === 'PARTIAL_SUCCESS'
    ) {
      return item.url;
    }
    return '';
  };

  const contractsUrl = readableForNineTab('department');
  const accountingUrl = readableForNineTab('accounting');
  const sharedFundUrl = readableForNineTab('shared_fund');

  const effectiveEntities =
    Array.isArray(workspace.entities) && workspace.entities.length > 0
      ? workspace.entities
      : OFFICIAL_LIVE_KNA_ENTITIES.map((e) => ({ ...e }));

  let nineTabBundle: NineTabReadOnlyBundle | null = null;
  if (contractsUrl || accountingUrl || sharedFundUrl) {
    try {
      const rawNineTab = await fetchNineTabFinancialOverviewReadOnly({
        sources: {
          contractsFileUrl: contractsUrl || undefined,
          accountingFileUrl: accountingUrl || undefined,
          sharedFundFileUrl: sharedFundUrl || undefined,
        },
        accessToken,
        entities: effectiveEntities,
      });

      nineTabBundle = memberScope
        ? filterNineTabBundleByMemberScope(rawNineTab, memberScope)
        : rawNineTab;

      // Cập nhật số dòng thực tế & thời điểm đồng bộ cho từng nguồn thành công độc lập
      const matchesFileHint = (fileLabel: string, hints: string[]): boolean => {
        const lower = fileLabel.toLowerCase();
        return hints.some((h) => lower.includes(h));
      };
      const sourceRowStats: Record<'department' | 'accounting' | 'shared_fund', { valid: number; warn: number }> = {
        department: {
          valid: nineTabBundle.contracts.length + nineTabBundle.receipts.length,
          warn: nineTabBundle.schemaDiagnostics.filter((d) =>
            matchesFileHint(d.file, ['hợp đồng', 'hop_dong', 'contracts']),
          ).length,
        },
        accounting: {
          valid:
            nineTabBundle.fixedExpenses.length +
            nineTabBundle.adHocExpenses.length +
            nineTabBundle.bankTransactions.length +
            nineTabBundle.cashBalances.length +
            nineTabBundle.monthlyBctc.length,
          warn: nineTabBundle.schemaDiagnostics.filter((d) =>
            matchesFileHint(d.file, ['kế toán', 'ke_toan', 'accounting']),
          ).length,
        },
        shared_fund: {
          valid: nineTabBundle.fundJournal.length + nineTabBundle.fundClosings.length,
          warn: nineTabBundle.schemaDiagnostics.filter((d) =>
            matchesFileHint(d.file, ['quỹ', 'quy_chi', 'shared_fund']),
          ).length,
        },
      };

      const nineTabSourceMap: Record<'contracts_file' | 'accounting_file' | 'shared_fund_file', 'department' | 'accounting' | 'shared_fund'> = {
        contracts_file: 'department',
        accounting_file: 'accounting',
        shared_fund_file: 'shared_fund',
      };

      for (const srcStatus of nineTabBundle.sources) {
        const mappedKey = nineTabSourceMap[srcStatus.sourceKey];
        if (!requestedKeys.includes(mappedKey) || !srcStatus.configured) continue;
        const current = items[mappedKey];
        if (srcStatus.ok) {
          const stats = sourceRowStats[mappedKey];
          items[mappedKey] = {
            ...current,
            validRowCount: Math.max(current.validRowCount, stats.valid),
            reviewRowCount: stats.warn,
            lastSyncedAt: nowISO,
            status:
              current.missingRequiredTabs.length > 0
                ? 'PARTIAL_SUCCESS'
                : stats.valid === 0 && current.validRowCount === 0
                  ? 'CONNECTED_EMPTY'
                  : 'CONNECTED',
          };
        } else if (srcStatus.error) {
          warnings.push(`${DATA_SOURCE_CATALOG[mappedKey].displayName}: ${srcStatus.error}`);
        }
      }
    } catch (err) {
      warnings.push(
        err instanceof Error ? err.message : 'Lỗi đọc dữ liệu 9 tab Tổng quan tài chính.',
      );
    }
  }

  // Bước 2: Đọc các tab mở rộng CFO từ đúng các nguồn hợp lệ được yêu cầu
  const cfoSourceInputs: Array<{ url: string; sourceHint: CfoSourceFileKey }> = [];
  if (sharedFundUrl) cfoSourceInputs.push({ url: sharedFundUrl, sourceHint: 'shared_fund' });
  if (accountingUrl) cfoSourceInputs.push({ url: accountingUrl, sourceHint: 'accounting' });
  if (contractsUrl) cfoSourceInputs.push({ url: contractsUrl, sourceHint: 'contracts' });

  let cfoBundle: CfoSheetExtensionBundle | null = null;
  if (cfoSourceInputs.length > 0) {
    try {
      const cfoRes = await fetchCfoExtensionsFromGoogleSheets({
        sourceUrls: cfoSourceInputs,
        accessToken,
        entities: effectiveEntities,
      });
      cfoBundle = cfoRes.bundle;
      if (cfoRes.warnings.length > 0) {
        warnings.push(...cfoRes.warnings);
      }
      // Bổ sung số dòng phát hiện được từ các tab mở rộng CFO vào từng nguồn
      const cfoCountBySource: Record<'department' | 'accounting' | 'shared_fund', number> = {
        department:
          cfoBundle.contractPipelineSupplements.length +
          cfoBundle.receiptAdjustments.length +
          cfoBundle.handoverReconciliations.length +
          cfoBundle.forecastHistory.length,
        accounting:
          cfoBundle.expenseAllocations.length +
          cfoBundle.fundReconciliations.length +
          cfoBundle.expenseBudgets.length +
          cfoBundle.restrictedCashItems.length,
        shared_fund: cfoBundle.fundHandovers.length + cfoBundle.fundPlans.length,
      };
      for (const k of ['department', 'accounting', 'shared_fund'] as const) {
        if (!requestedKeys.includes(k)) continue;
        const curr = items[k];
        if (
          curr.status === 'CONNECTED' ||
          curr.status === 'CONNECTED_EMPTY' ||
          curr.status === 'PARTIAL_SUCCESS'
        ) {
          const mergedRows = curr.validRowCount + cfoCountBySource[k];
          items[k] = {
            ...curr,
            validRowCount: mergedRows,
            lastSyncedAt: curr.lastSyncedAt ?? nowISO,
            status:
              curr.missingRequiredTabs.length > 0
                ? 'PARTIAL_SUCCESS'
                : mergedRows === 0
                  ? 'CONNECTED_EMPTY'
                  : 'CONNECTED',
          };
        }
      }
    } catch (err) {
      warnings.push(
        err instanceof Error ? err.message : 'Lỗi đọc các tab mở rộng CFO từ Google Sheets.',
      );
    }
  }

  // Bước 3: Nếu nguồn Đầu tư (KNA_Dau_tu) được cấu hình và hợp lệ, đánh dấu thời điểm đồng bộ metadata
  if (
    requestedKeys.includes('investment') &&
    (items.investment.status === 'CONNECTED' ||
      items.investment.status === 'CONNECTED_EMPTY' ||
      items.investment.status === 'PARTIAL_SUCCESS')
  ) {
    items.investment = {
      ...items.investment,
      lastSyncedAt: nowISO,
    };
  }

  const syncedKeys = requestedKeys.filter((k) => {
    const st = items[k].status;
    return st === 'CONNECTED' || st === 'CONNECTED_EMPTY' || st === 'PARTIAL_SUCCESS';
  });

  const mode: DataSourceMode = workspace.dataSourceMode ?? 'MULTI_SOURCE';
  return {
    summary: buildSourceRegistrySummary(items, mode),
    syncedKeys,
    nineTabBundle,
    cfoBundle,
    warnings,
    syncedAt: nowISO,
  };
}
