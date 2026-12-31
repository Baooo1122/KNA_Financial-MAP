// ============================================================================
// KNA FINANCE HUB V4.2 — CENTRALIZED 4-SOURCE GOOGLE SHEETS REGISTRY
// Chuyển hoàn toàn từ kiến trúc 1 file tổng 5 bảng lõi sang 4 file độc lập:
// 1. KNA_hop_dong       (department)  — READ-ONLY
// 2. KNA_Ke_toan        (accounting)  — READ-ONLY
// 3. KNA_Quy_chi_chung  (shared_fund) — READ-WRITE (theo quyền & phê duyệt)
// 4. KNA_Dau_tu         (investment)  — READ-WRITE (độc lập, chưa cấu hình không chặn 3 nguồn còn lại)
// ============================================================================

import { parseGoogleSheetUrl } from './engine.ts';
import type { DriveSourceConfig, LegalEntity, WorkspaceConfig } from './types.ts';

/**
 * 2 pháp nhân chính thức dùng để ký hợp đồng trên dữ liệu thực của KNA Group:
 * 1. CÔNG TY LUẬT TNHH MTV KNA
 * 2. CÔNG TY TNHH TƯ VẤN KNA
 */
export const OFFICIAL_LIVE_KNA_ENTITIES: readonly LegalEntity[] = Object.freeze([
  {
    id: 'KNA-LAW',
    code: 'KNA-LAW',
    name: 'CÔNG TY LUẬT TNHH MTV KNA',
    shortName: 'Công ty Luật KNA',
    taxCode: '',
  },
  {
    id: 'KNA-CONSULTING',
    code: 'KNA-TV',
    name: 'CÔNG TY TNHH TƯ VẤN KNA',
    shortName: 'Công ty Tư vấn KNA',
    taxCode: '',
  },
]);

const LEGACY_PLACEHOLDER_ENTITY_IDS = new Set(['KNA-HOLDINGS', 'KNA-TRADING', 'KNA-SERVICES']);

/**
 * Chuẩn hóa danh mục pháp nhân cho Chế độ dữ liệu thực:
 * - Nếu trống hoặc chỉ chứa 3 pháp nhân mẫu giả lập cũ (KNA-HOLDINGS/TRADING/SERVICES),
 *   tự động chuyển sang đúng 2 pháp nhân thực tế ký hợp đồng của KNA Group.
 * - Nếu Quản trị viên đã tùy chỉnh/lưu danh mục pháp nhân thực (VD bổ sung MST), giữ nguyên.
 */
export function normalizeLiveWorkspaceEntities(
  entities?: LegalEntity[] | null,
): LegalEntity[] {
  if (!Array.isArray(entities) || entities.length === 0) {
    return OFFICIAL_LIVE_KNA_ENTITIES.map((e) => ({ ...e }));
  }
  const allLegacyPlaceholders = entities.every((e) =>
    LEGACY_PLACEHOLDER_ENTITY_IDS.has((e?.id ?? '').trim().toUpperCase()),
  );
  if (allLegacyPlaceholders) {
    return OFFICIAL_LIVE_KNA_ENTITIES.map((e) => ({ ...e }));
  }
  return entities;
}

export type DataSourceMode = 'MULTI_SOURCE' | 'LEGACY_SINGLE_FILE';

export type DataSourceKey = 'department' | 'accounting' | 'shared_fund' | 'investment';

export type DataSourceAccessMode = 'READ_ONLY' | 'READ_WRITE';

export type DataSourceConnectionStatus =
  | 'CONNECTED'
  | 'PENDING_CHECK'
  | 'NOT_CONFIGURED'
  | 'INVALID_URL'
  | 'AUTH_REQUIRED'
  | 'ACCESS_DENIED'
  | 'BACKEND_UNAVAILABLE'
  | 'SCHEMA_MISMATCH'
  | 'CONNECTED_EMPTY'
  | 'PARTIAL_SUCCESS'
  | 'SYNC_FAILED'
  | 'SYNCING';

export const DRIVE_FOLDER_URL_ERROR_VI =
  'Bạn đang sử dụng liên kết thư mục. Vui lòng mở đúng file Google Sheets và sao chép đường dẫn của file.';

export const INVALID_SHEET_URL_ERROR_VI =
  'Đường dẫn Google Sheets không hợp lệ. Vui lòng mở đúng file Google Sheets có dạng https://docs.google.com/spreadsheets/d/...';

/**
 * 3 URL Google Sheets đã được Admin xác minh cho KNA Group.
 * Chỉ dùng tự động điền khi cấu hình hiện tại đang trống hoặc đang chứa link thư mục Drive.
 * KNA_Dau_tu (investment) TUYỆT ĐỐI để trống cho đến khi Admin cung cấp file thật.
 */
export const VERIFIED_DEFAULT_SOURCE_URLS: Readonly<Record<DataSourceKey, string>> = Object.freeze({
  shared_fund: 'https://docs.google.com/spreadsheets/d/1ddQ951MYp88iIIDxlAWAkl4hUYbIVrApYW1KlVcu7-E/edit',
  accounting: 'https://docs.google.com/spreadsheets/d/1TaOMl_ZjtWLBE6Bt-4mOF3Ki_446HZQb6HShGj3nZT0/edit',
  department: 'https://docs.google.com/spreadsheets/d/1LiqwnGtCa32zy7HtHiQqEzgMRJshzIY4y54CeBiXnnQ/edit',
  investment: '',
});

export const VERIFIED_SPREADSHEET_IDS: Readonly<Record<DataSourceKey, string>> = Object.freeze({
  shared_fund: '1ddQ951MYp88iIIDxlAWAkl4hUYbIVrApYW1KlVcu7-E',
  accounting: '1TaOMl_ZjtWLBE6Bt-4mOF3Ki_446HZQb6HShGj3nZT0',
  department: '1LiqwnGtCa32zy7HtHiQqEzgMRJshzIY4y54CeBiXnnQ',
  investment: '',
});

export interface SourceTabMappingSpec {
  id: string;
  businessName: string;
  expectedTabName: string;
  aliases: string[];
  required: boolean;
  headerRowHint: number;
  note?: string;
}

export interface DataSourceCatalogEntry {
  key: DataSourceKey;
  sourceId: 'KNA_hop_dong' | 'KNA_Ke_toan' | 'KNA_Quy_chi_chung' | 'KNA_Dau_tu';
  displayName: string;
  shortLabel: string;
  custodian: string;
  accessMode: DataSourceAccessMode;
  writeTargetTab?: string;
  requiredForCoreLive: boolean;
  verifiedDefaultUrl: string;
  description: string;
  tabMappings: SourceTabMappingSpec[];
}

export const DATA_SOURCE_ORDER: readonly DataSourceKey[] = [
  'department',
  'accounting',
  'shared_fund',
  'investment',
] as const;

export const DATA_SOURCE_CATALOG: Readonly<Record<DataSourceKey, DataSourceCatalogEntry>> = Object.freeze({
  department: {
    key: 'department',
    sourceId: 'KNA_hop_dong',
    displayName: 'Hợp đồng',
    shortLabel: 'KNA_hop_dong',
    custodian: 'Phòng Kinh doanh / Pháp lý',
    accessMode: 'READ_ONLY',
    requiredForCoreLive: true,
    verifiedDefaultUrl: VERIFIED_DEFAULT_SOURCE_URLS.department,
    description:
      'Quản lý danh mục hợp đồng, lịch thu tiền theo hợp đồng, tiền thực nhận và công nợ khách hàng (chỉ đọc từ luồng đồng bộ).',
    tabMappings: [
      {
        id: 'contracts_list',
        businessName: 'Hợp đồng',
        expectedTabName: 'Danh mục hợp đồng',
        aliases: ['Danh mục hợp đồng', 'Hop dong', 'Contracts', 'Danh sach hop dong'],
        required: true,
        headerRowHint: 7,
        note: 'Lịch thu tiền có thể quản lý ngay trong Danh mục hợp đồng.',
      },
      {
        id: 'actual_receipts',
        businessName: 'Tiền thực nhận',
        expectedTabName: 'Tiền thực nhận',
        aliases: ['Tiền thực nhận', 'Tien thuc nhan', 'Thu tien', 'Receipts', 'Thực thu'],
        required: true,
        headerRowHint: 7,
      },
      {
        id: 'milestones_reschedule',
        businessName: 'Mốc và dời lịch',
        expectedTabName: 'Mốc và dời lịch',
        aliases: ['Mốc và dời lịch', 'Moc va doi lich', 'Doi lich thu'],
        required: false,
        headerRowHint: 7,
      },
      {
        id: 'collection_schedule',
        businessName: 'Lịch thu tiền',
        expectedTabName: 'Lịch thu tiền',
        aliases: ['Lịch thu tiền', 'Lich thu tien', 'Ke hoach thu'],
        required: false,
        headerRowHint: 7,
      },
      {
        id: 'accounting_statement_copy',
        businessName: 'Sao kê từ kế toán',
        expectedTabName: 'Sao kê từ kế toán',
        aliases: ['Sao kê từ kế toán', 'Sao ke tu ke toan'],
        required: false,
        headerRowHint: 7,
      },
      {
        id: 'receipt_adjustments',
        businessName: 'Điều chỉnh thu',
        expectedTabName: 'Điều chỉnh thu',
        aliases: ['Điều chỉnh thu', 'Dieu chinh thu'],
        required: false,
        headerRowHint: 7,
      },
      {
        id: 'handover_reconciliation',
        businessName: 'Đối chiếu bàn giao',
        expectedTabName: 'Đối chiếu bàn giao',
        aliases: ['Đối chiếu bàn giao', 'Doi chieu ban giao'],
        required: false,
        headerRowHint: 7,
      },
      {
        id: 'forecast_history',
        businessName: 'Lịch sử dự báo',
        expectedTabName: 'Lịch sử dự báo',
        aliases: ['Lịch sử dự báo', 'Lich su du bao'],
        required: false,
        headerRowHint: 7,
      },
      {
        id: 'cfo_dashboard_contracts',
        businessName: 'Dashboard CFO',
        expectedTabName: 'Dashboard CFO',
        aliases: ['Dashboard CFO', 'Dashboard_CFO'],
        required: false,
        headerRowHint: 1,
      },
    ],
  },
  accounting: {
    key: 'accounting',
    sourceId: 'KNA_Ke_toan',
    displayName: 'Kế toán',
    shortLabel: 'KNA_Ke_toan',
    custodian: 'Phòng Kế toán',
    accessMode: 'READ_ONLY',
    requiredForCoreLive: true,
    verifiedDefaultUrl: VERIFIED_DEFAULT_SOURCE_URLS.accounting,
    description:
      'Sổ kế toán gốc gồm chi phí cố định, chi đột xuất, phân bổ chi, giao dịch ngân hàng, số dư và BCTC tháng (chỉ đọc 100%).',
    tabMappings: [
      {
        id: 'fixed_expenses',
        businessName: 'Chi phí cố định',
        expectedTabName: 'Chi phí cố định',
        aliases: ['Chi phí cố định', 'Chi phi co dinh'],
        required: true,
        headerRowHint: 7,
      },
      {
        id: 'adhoc_expenses',
        businessName: 'Chi phí đột xuất',
        expectedTabName: 'Chi đột xuất',
        aliases: ['Chi đột xuất', 'Chi dot xuat', 'Chi phí đột xuất', 'Chi phi dot xuat'],
        required: true,
        headerRowHint: 7,
      },
      {
        id: 'expense_allocation',
        businessName: 'Phân bổ chi',
        expectedTabName: 'Phân bổ chi',
        aliases: ['Phân bổ chi', 'Phan bo chi', 'Phân bổ chi phí'],
        required: true,
        headerRowHint: 7,
      },
      {
        id: 'bank_transactions',
        businessName: 'Giao dịch ngân hàng',
        expectedTabName: 'Giao dịch ngân hàng',
        aliases: ['Giao dịch ngân hàng', 'Giao dich ngan hang', 'Sao kê ngân hàng'],
        required: true,
        headerRowHint: 7,
      },
      {
        id: 'cash_balances',
        businessName: 'Số dư tiền công ty',
        expectedTabName: 'Số dư tiền công ty',
        aliases: ['Số dư tiền công ty', 'So du tien cong ty', 'Số dư tài khoản'],
        required: false,
        headerRowHint: 7,
      },
      {
        id: 'fund_reconciliation',
        businessName: 'Đối chiếu quỹ',
        expectedTabName: 'Đối chiếu quỹ',
        aliases: ['Đối chiếu quỹ', 'Doi chieu quy'],
        required: false,
        headerRowHint: 7,
      },
      {
        id: 'expense_budget',
        businessName: 'Ngân sách chi',
        expectedTabName: 'Ngân sách chi',
        aliases: ['Ngân sách chi', 'Ngan sach chi'],
        required: false,
        headerRowHint: 7,
      },
      {
        id: 'monthly_bctc',
        businessName: 'BCTC tháng',
        expectedTabName: 'BCTC tháng',
        aliases: ['BCTC tháng', 'BCTC thang', 'Báo cáo tài chính tháng'],
        required: false,
        headerRowHint: 1,
      },
      {
        id: 'cfo_dashboard_accounting',
        businessName: 'Dashboard CFO',
        expectedTabName: 'Dashboard CFO',
        aliases: ['Dashboard CFO', 'Dashboard_CFO'],
        required: false,
        headerRowHint: 1,
      },
    ],
  },
  shared_fund: {
    key: 'shared_fund',
    sourceId: 'KNA_Quy_chi_chung',
    displayName: 'Quỹ chi chung',
    shortLabel: 'KNA_Quy_chi_chung',
    custodian: 'Hành chính / Quản lý Quỹ',
    accessMode: 'READ_WRITE',
    writeTargetTab: 'Nhật ký quỹ',
    requiredForCoreLive: true,
    verifiedDefaultUrl: VERIFIED_DEFAULT_SOURCE_URLS.shared_fund,
    description:
      'Quản lý Nhật ký quỹ chi chung và Bàn giao GD quỹ; cho phép ghi giao dịch hợp lệ từ Web theo quyền và khóa chống trùng.',
    tabMappings: [
      {
        id: 'fund_journal',
        businessName: 'Nhật ký quỹ',
        expectedTabName: 'Nhật ký quỹ',
        aliases: ['Nhật ký quỹ', 'Nhat ky quy', 'Nhật ký quỹ chung'],
        required: true,
        headerRowHint: 7,
      },
      {
        id: 'fund_handover',
        businessName: 'Bàn giao quỹ',
        expectedTabName: 'Bàn giao GD quỹ',
        aliases: ['Bàn giao GD quỹ', 'Ban giao GD quy', 'Bàn giao quỹ', 'Bàn giao'],
        required: true,
        headerRowHint: 7,
      },
      {
        id: 'fund_closing',
        businessName: 'Chốt quỹ tháng',
        expectedTabName: 'Chốt quỹ tháng',
        aliases: ['Chốt quỹ tháng', 'Chot quy thang'],
        required: false,
        headerRowHint: 7,
      },
      {
        id: 'fund_plan',
        businessName: 'Kế hoạch quỹ',
        expectedTabName: 'Kế hoạch quỹ',
        aliases: ['Kế hoạch quỹ', 'Ke hoach quy'],
        required: false,
        headerRowHint: 7,
      },
      {
        id: 'cfo_dashboard_fund',
        businessName: 'Dashboard CFO',
        expectedTabName: 'Dashboard CFO',
        aliases: ['Dashboard CFO', 'Dashboard_CFO'],
        required: false,
        headerRowHint: 1,
      },
    ],
  },
  investment: {
    key: 'investment',
    sourceId: 'KNA_Dau_tu',
    displayName: 'Đầu tư tài chính',
    shortLabel: 'KNA_Dau_tu',
    custodian: 'Ban Tài chính / CFO',
    accessMode: 'READ_WRITE',
    writeTargetTab: 'Giao dịch cổ phiếu',
    requiredForCoreLive: false,
    verifiedDefaultUrl: '',
    description:
      'Sổ Đầu tư tài chính độc lập (Cổ phiếu, Tiền gửi, Giá đóng cửa, Danh mục tài khoản). Chưa cấu hình sẽ không ảnh hưởng 3 nguồn còn lại.',
    tabMappings: [
      {
        id: 'investment_core',
        businessName: 'Đầu tư tài chính',
        expectedTabName: 'Đầu tư tài chính',
        aliases: ['Đầu tư tài chính', 'Dau tu tai chinh', 'Giao dịch cổ phiếu', 'Giao dich co phieu'],
        required: true,
        headerRowHint: 7,
      },
      {
        id: 'term_deposits',
        businessName: 'Tiền gửi',
        expectedTabName: 'Tiền gửi',
        aliases: ['Tiền gửi', 'Tien gui', 'Tiền gửi kỳ hạn'],
        required: false,
        headerRowHint: 7,
      },
      {
        id: 'closing_prices',
        businessName: 'Giá đóng cửa',
        expectedTabName: 'Giá đóng cửa',
        aliases: ['Giá đóng cửa', 'Gia dong cua'],
        required: false,
        headerRowHint: 7,
      },
      {
        id: 'investment_accounts',
        businessName: 'Danh mục tài khoản',
        expectedTabName: 'Danh mục tài khoản',
        aliases: ['Danh mục tài khoản', 'Danh muc tai khoan'],
        required: false,
        headerRowHint: 7,
      },
    ],
  },
});

export interface DataSourceStatusUiMeta {
  labelVi: string;
  shortCategory: 'connected' | 'partial' | 'missing' | 'permission_denied' | 'error' | 'syncing';
  badgeClass: string;
  dotClass: string;
}

export const DATA_SOURCE_STATUS_META: Readonly<
  Record<DataSourceConnectionStatus, DataSourceStatusUiMeta>
> = Object.freeze({
  CONNECTED: {
    labelVi: 'Đã kết nối',
    shortCategory: 'connected',
    badgeClass: 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]',
    dotClass: 'bg-[#10B981]',
  },
  PARTIAL_SUCCESS: {
    labelVi: 'Kết nối một phần',
    shortCategory: 'partial',
    badgeClass: 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]',
    dotClass: 'bg-[#F59E0B]',
  },
  CONNECTED_EMPTY: {
    labelVi: 'Đã kết nối (Chưa có dữ liệu)',
    shortCategory: 'connected',
    badgeClass: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
    dotClass: 'bg-[#3B82F6]',
  },
  PENDING_CHECK: {
    labelVi: 'Đã cấu hình · Chờ đồng bộ',
    shortCategory: 'partial',
    badgeClass: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
    dotClass: 'bg-[#3B82F6]',
  },
  NOT_CONFIGURED: {
    labelVi: 'Chưa cấu hình',
    shortCategory: 'missing',
    badgeClass: 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]',
    dotClass: 'bg-[#94A3B8]',
  },
  INVALID_URL: {
    labelVi: 'URL không hợp lệ',
    shortCategory: 'error',
    badgeClass: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]',
    dotClass: 'bg-[#EF4444]',
  },
  AUTH_REQUIRED: {
    labelVi: 'Cần xác thực Google',
    shortCategory: 'permission_denied',
    badgeClass: 'bg-[#FFF7ED] text-[#C2410C] border-[#FED7AA]',
    dotClass: 'bg-[#F97316]',
  },
  ACCESS_DENIED: {
    labelVi: 'Chưa có quyền đọc',
    shortCategory: 'permission_denied',
    badgeClass: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]',
    dotClass: 'bg-[#DC2626]',
  },
  BACKEND_UNAVAILABLE: {
    labelVi: 'Máy chủ đồng bộ không sẵn sàng',
    shortCategory: 'error',
    badgeClass: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]',
    dotClass: 'bg-[#DC2626]',
  },
  SCHEMA_MISMATCH: {
    labelVi: 'Thiếu tab / Sai cấu trúc',
    shortCategory: 'error',
    badgeClass: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]',
    dotClass: 'bg-[#EF4444]',
  },
  SYNC_FAILED: {
    labelVi: 'Lỗi kết nối / đồng bộ',
    shortCategory: 'error',
    badgeClass: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]',
    dotClass: 'bg-[#EF4444]',
  },
  SYNCING: {
    labelVi: 'Đang đồng bộ...',
    shortCategory: 'syncing',
    badgeClass: 'bg-[#EDF7FD] text-[#1577AA] border-[#BAE6FD]',
    dotClass: 'bg-[#1D95D1]',
  },
});

export interface SourceMetadataTab {
  title: string;
  sheetId: number;
  rowCount?: number;
}

export interface SourceTabMappingResult {
  mappingId: string;
  businessName: string;
  expectedTabName: string;
  required: boolean;
  found: boolean;
  matchedTitle?: string;
  sheetId?: number;
  validRows?: number;
  warningRows?: number;
}

export interface SourceTechnicalError {
  endpoint?: string;
  httpStatus?: number;
  code?: string;
  requestId?: string;
  timestamp: string;
  message: string;
}

export interface DataSourceRegistryItem {
  key: DataSourceKey;
  sourceId: DataSourceCatalogEntry['sourceId'];
  displayName: string;
  custodian: string;
  accessMode: DataSourceAccessMode;
  url: string;
  spreadsheetId: string | null;
  spreadsheetTitle: string | null;
  status: DataSourceConnectionStatus;
  readPermission: 'granted' | 'denied' | 'unknown' | 'not_configured';
  writePermission: 'not_applicable' | 'available' | 'restricted' | 'not_configured';
  discoveredTabs: SourceMetadataTab[];
  tabMappings: SourceTabMappingResult[];
  detectedTabCount: number;
  validTabCount: number;
  missingRequiredTabs: string[];
  unverifiedOptionalTabs: string[];
  validRowCount: number;
  reviewRowCount: number;
  lastCheckedAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  technicalError: SourceTechnicalError | null;
}

export interface SourceRegistrySummary {
  mode: DataSourceMode;
  totalSources: number;
  configuredCount: number;
  connectedCount: number;
  partialCount: number;
  notConfiguredCount: number;
  errorCount: number;
  totalDetectedTabs: number;
  totalVerifiedMappedTabs: number;
  totalMissingRequiredTabs: number;
  allRequiredConnected: boolean;
  lastSyncedAt: string | null;
  items: Record<DataSourceKey, DataSourceRegistryItem>;
}

export function stripVnDiacritics(raw: string): string {
  return String(raw ?? '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function isGoogleDriveFolderUrl(rawUrl: string | null | undefined): boolean {
  const url = String(rawUrl ?? '').trim();
  if (!url) return false;
  return (
    /^https?:\/\/drive\.google\.com\/drive\/(u\/\d+\/)?folders\//i.test(url) ||
    /^https?:\/\/drive\.google\.com\/folderview\b/i.test(url) ||
    /^https?:\/\/drive\.google\.com\/drive\/my-drive\b/i.test(url)
  );
}

export interface SourceUrlValidationResult {
  kind: 'empty' | 'valid' | 'drive_folder' | 'invalid';
  spreadsheetId: string | null;
  canonicalUrl: string;
  message: string | null;
}

export function validateGoogleSheetSourceUrl(
  rawUrl: string | null | undefined,
): SourceUrlValidationResult {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) {
    return {
      kind: 'empty',
      spreadsheetId: null,
      canonicalUrl: '',
      message: null,
    };
  }
  if (isGoogleDriveFolderUrl(trimmed)) {
    return {
      kind: 'drive_folder',
      spreadsheetId: null,
      canonicalUrl: trimmed,
      message: DRIVE_FOLDER_URL_ERROR_VI,
    };
  }
  const parsed = parseGoogleSheetUrl(trimmed);
  if (!parsed) {
    return {
      kind: 'invalid',
      spreadsheetId: null,
      canonicalUrl: trimmed,
      message: INVALID_SHEET_URL_ERROR_VI,
    };
  }
  return {
    kind: 'valid',
    spreadsheetId: parsed.spreadsheetId,
    canonicalUrl: trimmed,
    message: null,
  };
}

/**
 * Chuẩn hóa `workspace.driveLinks` theo quy tắc V4.2 đã xác nhận:
 * - Nếu 3 nguồn đã xác minh (shared_fund, accounting, department) đang trống HOẶC chứa URL thư mục Drive,
 *   tự động điền URL Google Sheets chuẩn đã xác minh.
 * - Nếu Admin đã cấu hình một URL Google Sheets hợp lệ khác, giữ nguyên không ghi đè.
 * - Riêng nguồn Đầu tư tài chính (investment): không bao giờ tự điền URL mặc định và xóa nếu đang chứa link thư mục Drive.
 */
export function normalizeWorkspaceDriveLinksWithVerifiedDefaults(
  driveLinks?: WorkspaceConfig['driveLinks'] | null,
): WorkspaceConfig['driveLinks'] {
  const resolveVerified = (
    key: DataSourceKey,
    existing: DriveSourceConfig | undefined,
    fallbackLabel: string,
  ): DriveSourceConfig => {
    const rawUrl = (existing?.url ?? '').trim();
    const validation = validateGoogleSheetSourceUrl(rawUrl);
    const label = existing?.label?.trim() || fallbackLabel;

    if (key === 'investment') {
      if (validation.kind === 'drive_folder') {
        return { ...existing, label, url: '' };
      }
      return { ...existing, label, url: rawUrl };
    }

    if (validation.kind === 'empty' || validation.kind === 'drive_folder') {
      return {
        ...existing,
        label,
        url: VERIFIED_DEFAULT_SOURCE_URLS[key],
      };
    }

    return {
      ...existing,
      label,
      url: rawUrl,
    };
  };

  const existingInvestment = driveLinks?.investment;
  const resolvedInvestment = resolveVerified('investment', existingInvestment, 'Đầu tư tài chính');
  const existingFinanceRaw = (driveLinks?.finance?.url ?? '').trim();
  const financeValidation = validateGoogleSheetSourceUrl(existingFinanceRaw);

  return {
    accounting: resolveVerified('accounting', driveLinks?.accounting, 'Kế toán'),
    department: resolveVerified('department', driveLinks?.department, 'Hợp đồng'),
    shared_fund: resolveVerified('shared_fund', driveLinks?.shared_fund, 'Quỹ chi chung'),
    investment: resolvedInvestment,
    finance: {
      ...(driveLinks?.finance ?? {}),
      label: driveLinks?.finance?.label?.trim() || 'Tài chính',
      url: financeValidation.kind === 'drive_folder' ? '' : existingFinanceRaw,
    },
  };
}

export function getConfiguredSourceUrlFromWorkspace(
  workspace: WorkspaceConfig | null | undefined,
  key: DataSourceKey,
): string {
  if (!workspace?.driveLinks) return '';
  if (key === 'investment') {
    const raw = (workspace.driveLinks.investment?.url ?? '').trim();
    return isGoogleDriveFolderUrl(raw) ? '' : raw;
  }
  const raw = (workspace.driveLinks[key]?.url ?? '').trim();
  return isGoogleDriveFolderUrl(raw) ? '' : raw;
}

/**
 * Đối chiếu danh sách tab metadata thực tế (title + sheetId) với bảng mapping nghiệp vụ của từng nguồn.
 * Không bao giờ giả định các tab chưa tồn tại trong metadata là đã kết nối.
 */
export function matchMetadataTabsToSource(
  sourceKey: DataSourceKey,
  discoveredTabs: SourceMetadataTab[],
  rowCountsByTitle?: Record<string, { validRows: number; warningRows: number }>,
): {
  tabMappings: SourceTabMappingResult[];
  validTabCount: number;
  missingRequiredTabs: string[];
  unverifiedOptionalTabs: string[];
} {
  const catalog = DATA_SOURCE_CATALOG[sourceKey];
  const normalizedDiscovered = discoveredTabs.map((tab) => ({
    tab,
    ascii: stripVnDiacritics(tab.title),
  }));

  const tabMappings: SourceTabMappingResult[] = catalog.tabMappings.map((spec) => {
    let matched: SourceMetadataTab | undefined;
    for (const alias of spec.aliases) {
      const aAlias = stripVnDiacritics(alias);
      const exact = normalizedDiscovered.find((d) => d.ascii === aAlias);
      if (exact) {
        matched = exact.tab;
        break;
      }
    }
    if (!matched) {
      for (const alias of spec.aliases) {
        const aAlias = stripVnDiacritics(alias);
        const partial = normalizedDiscovered.find((d) => d.ascii.includes(aAlias));
        if (partial) {
          matched = partial.tab;
          break;
        }
      }
    }
    const counts = matched && rowCountsByTitle ? rowCountsByTitle[matched.title] : undefined;
    return {
      mappingId: spec.id,
      businessName: spec.businessName,
      expectedTabName: spec.expectedTabName,
      required: spec.required,
      found: Boolean(matched),
      matchedTitle: matched?.title,
      sheetId: matched?.sheetId,
      validRows: counts?.validRows,
      warningRows: counts?.warningRows,
    };
  });

  const validTabCount = tabMappings.filter((m) => m.found).length;
  const missingRequiredTabs = tabMappings
    .filter((m) => m.required && !m.found)
    .map((m) => m.expectedTabName);
  const unverifiedOptionalTabs = tabMappings
    .filter((m) => !m.required && !m.found)
    .map((m) => m.expectedTabName);

  return {
    tabMappings,
    validTabCount,
    missingRequiredTabs,
    unverifiedOptionalTabs,
  };
}

export function createInitialSourceRegistryItem(
  key: DataSourceKey,
  url: string,
): DataSourceRegistryItem {
  const catalog = DATA_SOURCE_CATALOG[key];
  const validation = validateGoogleSheetSourceUrl(url);
  const status: DataSourceConnectionStatus =
    validation.kind === 'empty'
      ? 'NOT_CONFIGURED'
      : validation.kind === 'valid'
        ? 'PENDING_CHECK'
        : 'INVALID_URL';

  return {
    key,
    sourceId: catalog.sourceId,
    displayName: catalog.displayName,
    custodian: catalog.custodian,
    accessMode: catalog.accessMode,
    url: validation.canonicalUrl,
    spreadsheetId: validation.spreadsheetId,
    spreadsheetTitle: null,
    status,
    readPermission: validation.kind === 'empty' ? 'not_configured' : 'unknown',
    writePermission:
      catalog.accessMode === 'READ_ONLY'
        ? 'not_applicable'
        : validation.kind === 'empty'
          ? 'not_configured'
          : 'available',
    discoveredTabs: [],
    tabMappings: catalog.tabMappings.map((spec) => ({
      mappingId: spec.id,
      businessName: spec.businessName,
      expectedTabName: spec.expectedTabName,
      required: spec.required,
      found: false,
    })),
    detectedTabCount: 0,
    validTabCount: 0,
    missingRequiredTabs: [],
    unverifiedOptionalTabs: [],
    validRowCount: 0,
    reviewRowCount: 0,
    lastCheckedAt: null,
    lastSyncedAt: null,
    lastError: validation.message,
    technicalError: null,
  };
}

export function buildSourceRegistrySummary(
  items: Record<DataSourceKey, DataSourceRegistryItem>,
  mode: DataSourceMode = 'MULTI_SOURCE',
): SourceRegistrySummary {
  const list = DATA_SOURCE_ORDER.map((k) => items[k]);
  let connectedCount = 0;
  let partialCount = 0;
  let notConfiguredCount = 0;
  let errorCount = 0;
  let totalDetectedTabs = 0;
  let totalVerifiedMappedTabs = 0;
  let totalMissingRequiredTabs = 0;
  let latestSyncedMs = 0;
  let lastSyncedAt: string | null = null;

  let configuredCount = 0;
  for (const item of list) {
    if (item.spreadsheetId) {
      configuredCount += 1;
    }

    if (item.status === 'CONNECTED' || item.status === 'CONNECTED_EMPTY') {
      connectedCount += 1;
    } else if (item.status === 'PARTIAL_SUCCESS') {
      partialCount += 1;
    } else if (item.status === 'NOT_CONFIGURED') {
      notConfiguredCount += 1;
    } else if (item.status !== 'SYNCING' && item.status !== 'PENDING_CHECK') {
      errorCount += 1;
    }

    totalDetectedTabs += item.detectedTabCount;
    totalVerifiedMappedTabs += item.validTabCount;
    totalMissingRequiredTabs += item.missingRequiredTabs.length;

    if (item.lastSyncedAt) {
      const ms = Date.parse(item.lastSyncedAt);
      if (!Number.isNaN(ms) && ms >= latestSyncedMs) {
        latestSyncedMs = ms;
        lastSyncedAt = item.lastSyncedAt;
      }
    }
  }

  const allRequiredConnected = DATA_SOURCE_ORDER.filter(
    (k) => DATA_SOURCE_CATALOG[k].requiredForCoreLive,
  ).every((k) => {
    const st = items[k].status;
    return st === 'CONNECTED' || st === 'CONNECTED_EMPTY';
  });

  return {
    mode,
    totalSources: list.length,
    configuredCount,
    connectedCount,
    partialCount,
    notConfiguredCount,
    errorCount,
    totalDetectedTabs,
    totalVerifiedMappedTabs,
    totalMissingRequiredTabs,
    allRequiredConnected,
    lastSyncedAt,
    items,
  };
}
