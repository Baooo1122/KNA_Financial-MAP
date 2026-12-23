import {
  createEmptyNineTabBundle,
  parseNineTabBankTransactionsMatrix,
  parseNineTabCashBalancesMatrix,
  parseNineTabContractsMatrix,
  parseNineTabExpensesMatrix,
  parseNineTabFundClosingMatrix,
  parseNineTabFundJournalMatrix,
  parseNineTabMonthlyBctcMatrix,
  parseNineTabReceiptsMatrix,
  resolveEntityIdStrict,
  stripVietnameseDiacritics,
  type NineTabReadOnlyBundle,
  type NineTabSourceKey,
  type NineTabSourceStatus,
  type SheetSchemaDiagnostic,
} from '../domain/financialOverview.ts';
import { parseGoogleSheetUrl } from '../domain/engine.ts';
import { fetchWithRetryBackoff } from '../domain/syncReliability.ts';
import type { LegalEntity } from '../domain/types.ts';

export interface NineTabSourceInput {
  contractsFileUrl?: string;
  accountingFileUrl?: string;
  sharedFundFileUrl?: string;
}

interface SpreadsheetMetadataSheet {
  properties?: {
    title?: string;
    sheetId?: number;
  };
}

interface SpreadsheetMetadataResponse {
  properties?: { title?: string };
  sheets?: SpreadsheetMetadataSheet[];
}

interface BatchGetValuesResponse {
  valueRanges?: Array<{
    range?: string;
    values?: unknown[][];
  }>;
}

function findMatchingTabTitle(
  availableTitles: string[],
  candidates: string[],
): string | null {
  const normalized = availableTitles.map((t) => ({
    original: t,
    ascii: stripVietnameseDiacritics(t),
  }));
  for (const cand of candidates) {
    const aCand = stripVietnameseDiacritics(cand);
    const exact = normalized.find((item) => item.ascii === aCand);
    if (exact) return exact.original;
  }
  for (const cand of candidates) {
    const aCand = stripVietnameseDiacritics(cand);
    const partial = normalized.find((item) => item.ascii.includes(aCand));
    if (partial) return partial.original;
  }
  return null;
}

function quoteA1Tab(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

async function fetchSpreadsheetMetadataReadOnly(
  spreadsheetId: string,
  accessToken: string,
): Promise<SpreadsheetMetadataResponse> {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId,
  )}?fields=properties.title,sheets.properties(title,sheetId)`;
  const res = await fetchWithRetryBackoff(
    url,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    { maxAttempts: 2 },
  );
  if (!res.ok) {
    if (res.status === 401) {
      throw new Error('Phiên Google Sheets hết hạn (401). Vui lòng kết nối lại Google Workspace.');
    }
    if (res.status === 403) {
      throw new Error('Tài khoản chưa được cấp quyền xem (Read-only) file Google Sheets này (403).');
    }
    if (res.status === 404) {
      throw new Error('Không tìm thấy file Google Sheets đã cấu hình (404).');
    }
    throw new Error(`Không thể đọc cấu trúc file Google Sheets (HTTP ${res.status}).`);
  }
  return (await res.json()) as SpreadsheetMetadataResponse;
}

async function batchGetRangesReadOnly(
  spreadsheetId: string,
  ranges: string[],
  accessToken: string,
): Promise<unknown[][][]> {
  if (ranges.length === 0) return [];
  const params = new URLSearchParams();
  params.set('valueRenderOption', 'UNFORMATTED_VALUE');
  params.set('dateTimeRenderOption', 'SERIAL_NUMBER');
  for (const r of ranges) {
    params.append('ranges', r);
  }
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId,
  )}/values:batchGet?${params.toString()}`;
  const res = await fetchWithRetryBackoff(
    url,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    { maxAttempts: 2 },
  );
  if (!res.ok) {
    throw new Error(`Không thể đọc dữ liệu tab Google Sheets (HTTP ${res.status}).`);
  }
  const json = (await res.json()) as BatchGetValuesResponse;
  const valueRanges = json.valueRanges ?? [];
  return ranges.map((_r, idx) => valueRanges[idx]?.values ?? []);
}

/**
 * Bộ đọc 9 tab từ 3 file Google Sheets nâng cấp — TUYỆT ĐỐI CHỈ ĐỌC (READ-ONLY).
 * - Chỉ sử dụng phương thức GET với `UNFORMATTED_VALUE` + `SERIAL_NUMBER`.
 * - Không ghi bất kỳ ô nào, không tạo cột ID, không sửa công thức hay định dạng Google Sheets nguồn.
 */
export async function fetchNineTabFinancialOverviewReadOnly(params: {
  sources: NineTabSourceInput;
  accessToken: string;
  entities: LegalEntity[];
}): Promise<NineTabReadOnlyBundle> {
  const { sources, accessToken, entities } = params;
  const bundle = createEmptyNineTabBundle();
  bundle.fetchedAt = new Date().toISOString();

  const sourceConfigs: Array<{
    key: NineTabSourceKey;
    label: string;
    url: string;
    tabsExpected: number;
  }> = [
    {
      key: 'contracts_file',
      label: 'KNA_hop_dong (Hợp đồng & Tiền thực nhận)',
      url: (sources.contractsFileUrl ?? '').trim(),
      tabsExpected: 2,
    },
    {
      key: 'accounting_file',
      label: 'KNA_Ke_toan (Ngân hàng, Số dư, Chi phí, BCTC tháng)',
      url: (sources.accountingFileUrl ?? '').trim(),
      tabsExpected: 5,
    },
    {
      key: 'shared_fund_file',
      label: 'KNA_Quy_chi_chung (Nhật ký quỹ & Chốt quỹ tháng)',
      url: (sources.sharedFundFileUrl ?? '').trim(),
      tabsExpected: 2,
    },
  ];

  // Xử lý từng file nguồn độc lập để 1 file thiếu quyền/chưa cấu hình không làm sập toàn bộ
  for (const cfg of sourceConfigs) {
    const parsedUrl = cfg.url ? parseGoogleSheetUrl(cfg.url) : null;
    if (!parsedUrl?.spreadsheetId) {
      bundle.sources.push({
        sourceKey: cfg.key,
        label: cfg.label,
        configured: false,
        ok: false,
        tabsLoaded: 0,
        tabsExpected: cfg.tabsExpected,
        error: cfg.url
          ? 'Đường dẫn cấu hình không phải URL Google Sheets hợp lệ (cần liên kết /spreadsheets/d/...).'
          : 'Chưa cấu hình liên kết Google Sheets cho nguồn này.',
      });
      continue;
    }

    const status: NineTabSourceStatus = {
      sourceKey: cfg.key,
      label: cfg.label,
      configured: true,
      ok: false,
      tabsLoaded: 0,
      tabsExpected: cfg.tabsExpected,
    };

    try {
      const meta = await fetchSpreadsheetMetadataReadOnly(parsedUrl.spreadsheetId, accessToken);
      const sheetTitles = (meta.sheets ?? [])
        .map((s) => s.properties?.title ?? '')
        .filter(Boolean);
      const fileTitle = meta.properties?.title || cfg.label;

      const missingTabDiag = (tabName: string): SheetSchemaDiagnostic => ({
        file: fileTitle,
        tab: tabName,
        columnName: '(toàn bộ tab)',
        issueType: 'missing_tab',
        message: `[${fileTitle}] Không tìm thấy tab "${tabName}".`,
      });

      if (cfg.key === 'contracts_file') {
        const contractsTab = findMatchingTabTitle(sheetTitles, ['Danh mục hợp đồng', 'Hop dong']);
        const receiptsTab = findMatchingTabTitle(sheetTitles, ['Tiền thực nhận', 'Tien thuc nhan']);
        const ranges: string[] = [];
        const keys: Array<'contracts' | 'receipts'> = [];
        if (contractsTab) {
          ranges.push(`${quoteA1Tab(contractsTab)}!A1:AV`);
          keys.push('contracts');
        } else {
          bundle.schemaDiagnostics.push(missingTabDiag('Danh mục hợp đồng'));
        }
        if (receiptsTab) {
          ranges.push(`${quoteA1Tab(receiptsTab)}!A1:Z`);
          keys.push('receipts');
        } else {
          bundle.schemaDiagnostics.push(missingTabDiag('Tiền thực nhận'));
        }

        const matrices = await batchGetRangesReadOnly(parsedUrl.spreadsheetId, ranges, accessToken);
        for (let i = 0; i < keys.length; i += 1) {
          const k = keys[i];
          const rows = matrices[i] ?? [];
          if (k === 'contracts') {
            const res = parseNineTabContractsMatrix(rows, entities, fileTitle, contractsTab!);
            bundle.contracts.push(...res.records);
            bundle.schemaDiagnostics.push(...res.diagnostics);
            bundle.rowIssues.push(...res.issues);
            if (res.diagnostics.length === 0) status.tabsLoaded += 1;
          } else {
            const res = parseNineTabReceiptsMatrix(rows, entities, fileTitle, receiptsTab!);
            bundle.receipts.push(...res.records);
            bundle.schemaDiagnostics.push(...res.diagnostics);
            bundle.rowIssues.push(...res.issues);
            if (res.diagnostics.length === 0) status.tabsLoaded += 1;
          }
        }
        status.ok = status.tabsLoaded > 0;
      } else if (cfg.key === 'accounting_file') {
        const bankTab = findMatchingTabTitle(sheetTitles, ['Giao dịch ngân hàng', 'Giao dich ngan hang']);
        const balTab = findMatchingTabTitle(sheetTitles, ['Số dư tiền công ty', 'So du tien cong ty']);
        const fixedTab = findMatchingTabTitle(sheetTitles, ['Chi phí cố định', 'Chi phi co dinh']);
        const adHocTab = findMatchingTabTitle(sheetTitles, ['Chi đột xuất', 'Chi dot xuat']);
        const bctcTab = findMatchingTabTitle(sheetTitles, ['BCTC tháng', 'BCTC thang']);

        const ranges: string[] = [];
        const keys: Array<'bank' | 'bal' | 'fixed' | 'adhoc' | 'bctc'> = [];

        if (bankTab) {
          ranges.push(`${quoteA1Tab(bankTab)}!A1:V`);
          keys.push('bank');
        } else {
          bundle.schemaDiagnostics.push(missingTabDiag('Giao dịch ngân hàng'));
        }
        if (balTab) {
          ranges.push(`${quoteA1Tab(balTab)}!A1:AC`);
          keys.push('bal');
        } else {
          bundle.schemaDiagnostics.push(missingTabDiag('Số dư tiền công ty'));
        }
        if (fixedTab) {
          ranges.push(`${quoteA1Tab(fixedTab)}!A1:AF`);
          keys.push('fixed');
        } else {
          bundle.schemaDiagnostics.push(missingTabDiag('Chi phí cố định'));
        }
        if (adHocTab) {
          ranges.push(`${quoteA1Tab(adHocTab)}!A1:AG`);
          keys.push('adhoc');
        } else {
          bundle.schemaDiagnostics.push(missingTabDiag('Chi đột xuất'));
        }
        if (bctcTab) {
          ranges.push(`${quoteA1Tab(bctcTab)}!A1:P`);
          keys.push('bctc');
        } else {
          bundle.schemaDiagnostics.push(missingTabDiag('BCTC tháng'));
        }

        const matrices = await batchGetRangesReadOnly(parsedUrl.spreadsheetId, ranges, accessToken);
        for (let i = 0; i < keys.length; i += 1) {
          const k = keys[i];
          const rows = matrices[i] ?? [];
          if (k === 'bank') {
            const res = parseNineTabBankTransactionsMatrix(rows, entities, fileTitle, bankTab!);
            bundle.bankTransactions.push(...res.records);
            bundle.schemaDiagnostics.push(...res.diagnostics);
            bundle.rowIssues.push(...res.issues);
            if (res.diagnostics.length === 0) status.tabsLoaded += 1;
          } else if (k === 'bal') {
            const res = parseNineTabCashBalancesMatrix(rows, entities, fileTitle, balTab!);
            bundle.cashBalances.push(...res.records);
            bundle.schemaDiagnostics.push(...res.diagnostics);
            bundle.rowIssues.push(...res.issues);
            if (res.diagnostics.length === 0) status.tabsLoaded += 1;
          } else if (k === 'fixed') {
            const res = parseNineTabExpensesMatrix(rows, entities, 'chi_phi_co_dinh', fileTitle);
            bundle.fixedExpenses.push(...res.records);
            bundle.schemaDiagnostics.push(...res.diagnostics);
            bundle.rowIssues.push(...res.issues);
            if (res.diagnostics.length === 0) status.tabsLoaded += 1;
          } else if (k === 'adhoc') {
            const res = parseNineTabExpensesMatrix(rows, entities, 'chi_dot_xuat', fileTitle);
            bundle.adHocExpenses.push(...res.records);
            bundle.schemaDiagnostics.push(...res.diagnostics);
            bundle.rowIssues.push(...res.issues);
            if (res.diagnostics.length === 0) status.tabsLoaded += 1;
          } else {
            const res = parseNineTabMonthlyBctcMatrix(rows, entities, fileTitle, bctcTab!);
            bundle.monthlyBctc.push(...res.records);
            bundle.schemaDiagnostics.push(...res.diagnostics);
            bundle.rowIssues.push(...res.issues);
            if (res.diagnostics.length === 0) status.tabsLoaded += 1;
          }
        }
        status.ok = status.tabsLoaded > 0;
      } else {
        const journalTab = findMatchingTabTitle(sheetTitles, ['Nhật ký quỹ', 'Nhat ky quy']);
        const closingTab = findMatchingTabTitle(sheetTitles, ['Chốt quỹ tháng', 'Chot quy thang']);
        const configTab = findMatchingTabTitle(sheetTitles, ['Cấu hình quỹ', 'Cau hinh quy', 'Cấu hình']);

        const ranges: string[] = [];
        const keys: Array<'config' | 'journal' | 'closing'> = [];
        if (configTab) {
          ranges.push(`${quoteA1Tab(configTab)}!F6:F6`);
          keys.push('config');
        }
        if (journalTab) {
          ranges.push(`${quoteA1Tab(journalTab)}!A1:U`);
          keys.push('journal');
        } else {
          bundle.schemaDiagnostics.push(missingTabDiag('Nhật ký quỹ'));
        }
        if (closingTab) {
          ranges.push(`${quoteA1Tab(closingTab)}!A1:AA`);
          keys.push('closing');
        } else {
          bundle.schemaDiagnostics.push(missingTabDiag('Chốt quỹ tháng'));
        }

        const matrices = await batchGetRangesReadOnly(parsedUrl.spreadsheetId, ranges, accessToken);
        let fundEntityId = entities[0]?.id ?? '';
        const configIdx = keys.indexOf('config');
        if (configIdx >= 0) {
          const rawFundEntity = matrices[configIdx]?.[0]?.[0];
          const resolved = resolveEntityIdStrict(rawFundEntity, entities);
          if (resolved.entityId) fundEntityId = resolved.entityId;
        }

        for (let i = 0; i < keys.length; i += 1) {
          const k = keys[i];
          const rows = matrices[i] ?? [];
          if (k === 'journal') {
            const res = parseNineTabFundJournalMatrix(rows, entities, fundEntityId, fileTitle, journalTab!);
            bundle.fundJournal.push(...res.records);
            bundle.schemaDiagnostics.push(...res.diagnostics);
            bundle.rowIssues.push(...res.issues);
            if (res.diagnostics.length === 0) status.tabsLoaded += 1;
          } else if (k === 'closing') {
            const res = parseNineTabFundClosingMatrix(rows, entities, fundEntityId, fileTitle, closingTab!);
            bundle.fundClosings.push(...res.records);
            bundle.schemaDiagnostics.push(...res.diagnostics);
            bundle.rowIssues.push(...res.issues);
            if (res.diagnostics.length === 0) status.tabsLoaded += 1;
          }
        }
        status.ok = status.tabsLoaded > 0;
      }
    } catch (err) {
      status.ok = false;
      status.error =
        err instanceof Error ? err.message : 'Lỗi không xác định khi đọc nguồn Google Sheets.';
    }

    bundle.sources.push(status);
  }

  return bundle;
}
