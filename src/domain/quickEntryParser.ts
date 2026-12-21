import { addDaysISO, addMonthsISO, normalizeCodeValue } from './engine.ts';
import type {
  ExpenseCostBehavior,
  ExpensePlanType,
  ExpenseRecord,
  ExpenseRecurrenceType,
  InvestmentAssetClass,
  InvestmentMaturityAction,
  InvestmentRecord,
  LegalEntity,
  UserRole,
} from './types.ts';

export type QuickEntryMode = 'expense' | 'investment';

export interface QuickExpenseDraft {
  mode: 'expense';
  entityId: string;
  vendor: string;
  category: string;
  description: string;
  amount: number | null;
  incurredDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  paidNow: boolean;
  planType: ExpensePlanType;
  recurrenceType: ExpenseRecurrenceType;
  recurrenceCycle: string;
  costBehavior: ExpenseCostBehavior;
  sourceRole: Exclude<UserRole, 'admin'>;
  department: string;
  unplannedReason: string;
  code: string;
}

export interface QuickInvestmentDraft {
  mode: 'investment';
  entityId: string;
  assetClass: InvestmentAssetClass | '';
  name: string;
  institution: string;
  principalAmount: number | null;
  expectedYieldPct: number | null;
  startDate: string; // YYYY-MM-DD
  tenorMonths: number | null;
  tenorDays: number | null;
  maturityDate: string; // YYYY-MM-DD or ''
  maturityAction: InvestmentMaturityAction;
  estimatedTaxFeePct: number;
  createMaturityCashflow: boolean;
  note: string;
  code: string;
}

export type QuickEntryDraft = QuickExpenseDraft | QuickInvestmentDraft;

export interface MissingFieldDescriptor {
  field: string;
  label: string;
  prompt: string;
  suggestions: Array<{ label: string; value: string; patch: Record<string, unknown> }>;
}

export interface QuickEntryParseResult {
  draft: QuickEntryDraft;
  detectedMode: QuickEntryMode;
  missingFields: MissingFieldDescriptor[];
  isComplete: boolean;
  assistantMessage: string;
  extractedHighlights: string[];
  parsedBy: 'rules' | 'gemini_hybrid';
  confidenceNote?: string;
}

export interface RecurringExpenseTemplate {
  id: string;
  label: string;
  commandText: string;
  vendor: string;
  category: string;
  defaultCycle: string;
  sampleAmount?: number;
  entityId?: string;
}

export function stripViDiacritics(raw: string): string {
  return String(raw ?? '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

function normalizeSpacing(raw: string): string {
  return String(raw ?? '').trim().replace(/\s+/g, ' ');
}

function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, '0');
}

function makeCodeSuffix(dateISO: string): string {
  const compact = (dateISO || '2026-01-01').replace(/-/g, '').slice(2, 8);
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${compact}-${rand}`;
}

export function createEmptyExpenseDraft(
  referenceDateISO: string,
  defaultEntityId = '',
): QuickExpenseDraft {
  return {
    mode: 'expense',
    entityId: defaultEntityId,
    vendor: '',
    category: '',
    description: '',
    amount: null,
    incurredDate: referenceDateISO,
    dueDate: referenceDateISO,
    paidNow: true,
    planType: 'planned',
    recurrenceType: 'recurring',
    recurrenceCycle: 'Hàng tháng',
    costBehavior: 'fixed',
    sourceRole: 'shared_fund',
    department: 'Hành chính - Quỹ chi chung',
    unplannedReason: '',
    code: `CP-TX-${makeCodeSuffix(referenceDateISO)}`,
  };
}

export function createEmptyInvestmentDraft(
  referenceDateISO: string,
  defaultEntityId = '',
): QuickInvestmentDraft {
  return {
    mode: 'investment',
    entityId: defaultEntityId,
    assetClass: '',
    name: '',
    institution: '',
    principalAmount: null,
    expectedYieldPct: null,
    startDate: referenceDateISO,
    tenorMonths: null,
    tenorDays: null,
    maturityDate: '',
    maturityAction: 'rollover',
    estimatedTaxFeePct: 0,
    createMaturityCashflow: false,
    note: '',
    code: `DT-NR-${makeCodeSuffix(referenceDateISO)}`,
  };
}

export function detectEntryModeFromText(
  text: string,
  fallbackMode: QuickEntryMode,
): QuickEntryMode {
  const ascii = stripViDiacritics(text);
  if (!ascii) return fallbackMode;

  if (/^(dt|dau tu|gui tiet kiem|gui ky han|mua trai phieu|mua ccq|mua quy)\b/.test(ascii)) {
    return 'investment';
  }
  if (/^(chi|tt|thanh toan|tra tien|vua chi|moi chi)\b/.test(ascii)) {
    return 'expense';
  }

  const investmentSignals = [
    'dau tu',
    'tiet kiem',
    'gui ky han',
    'gui ngan hang',
    'trai phieu',
    'chung chi quy',
    'ccq',
    'tien nhan roi',
    'lai suat',
    'loi suat',
    'dao han',
    'tai tuc',
    'gop von',
    'quy mo',
  ];
  const expenseSignals = [
    'chi phi',
    'tien dien',
    'tien nuoc',
    'thue van phong',
    'thue vp',
    'internet',
    'van phong pham',
    'vpp',
    'tap vu',
    'tiep khach',
    'luong',
    'bhxh',
    'hoa don',
    'quy chi chung',
    'chi thuong xuyen',
  ];

  const invScore = investmentSignals.filter((kw) => ascii.includes(kw)).length;
  const expScore = expenseSignals.filter((kw) => ascii.includes(kw)).length;

  if (invScore > expScore) return 'investment';
  if (expScore > invScore) return 'expense';
  return fallbackMode;
}

/**
 * Parse Vietnamese financial shorthand amounts safely:
 * - "4.5tr", "4,5tr", "4tr5", "4.5 triệu", "4 triệu 5", "4m" -> 4_500_000
 * - "1.2ty", "1ty2", "1,5 tỷ", "2 tỷ 3" -> 1_200_000_000 / 1_500_000_000 / 2_300_000_000
 * - "350k", "350 nghìn", "350 ngàn" -> 350_000
 * - "4.500.000", "4,500,000", "500000000" -> exact VND
 * Ignores dates (25/12), percentages (5.2%), and tenors (3t, 6 tháng).
 */
export function parseVietnameseShorthandAmount(text: string): {
  amount: number | null;
  matchedText: string;
} {
  const cleaned = String(text ?? '')
    .replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, ' ')
    .replace(/\b\d{4}[/-]\d{1,2}[/-]\d{1,2}\b/g, ' ')
    .replace(/\d+(?:[.,]\d+)?\s*%(?:\s*\/\s*n[aă]m)?/gi, ' ');

  // Pattern 1: "4tr5", "1ty2", "2tr85", "1 tỷ 5", "4 triệu 5"
  const splitUnitRegex =
    /(\d+)\s*(t[yỷ]|ti|tr|tri[eệ]u)\s*(\d{1,3})(?!\s*(?:%|th[aá]ng|ng[aà]y|n[aă]m|t\b))/i;
  const splitMatch = cleaned.match(splitUnitRegex);
  if (splitMatch) {
    const whole = Number(splitMatch[1]);
    const unitAscii = stripViDiacritics(splitMatch[2]);
    const fracDigits = splitMatch[3];
    const frac = Number(fracDigits) / Math.pow(10, fracDigits.length);
    const mult = unitAscii.startsWith('ty') || unitAscii === 'ti' ? 1_000_000_000 : 1_000_000;
    const val = Math.round((whole + frac) * mult);
    if (Number.isFinite(val) && val > 0) {
      return { amount: val, matchedText: splitMatch[0] };
    }
  }

  // Pattern 2: "4.5tr", "4,5 triệu", "1.2ty", "350k", "500m", "200 nghìn"
  const unitRegex =
    /(\d+(?:[.,]\d+)?)\s*(t[yỷ]\b|ti\b|tri[eệ]u\b|tr\b|m\b|ngh[iì]n\b|ng[aà]n\b|k\b|vn[dđ]\b|d\b|đ\b)/i;
  const unitMatch = cleaned.match(unitRegex);
  if (unitMatch) {
    const numStr = unitMatch[1].replace(',', '.');
    const base = Number(numStr);
    const unitAscii = stripViDiacritics(unitMatch[2]);
    let mult = 1;
    if (unitAscii === 'ty' || unitAscii === 'ti') mult = 1_000_000_000;
    else if (unitAscii === 'tr' || unitAscii === 'trieu' || unitAscii === 'm') mult = 1_000_000;
    else if (unitAscii === 'k' || unitAscii === 'nghin' || unitAscii === 'ngan') mult = 1_000;
    const val = Math.round(base * mult);
    if (Number.isFinite(val) && val > 0) {
      return { amount: val, matchedText: unitMatch[0] };
    }
  }

  // Pattern 3: Formatted VND integers like "4.500.000", "4,500,000", "18000000" (>= 10,000 VND)
  const plainVndRegex = /\b(\d{1,3}(?:[.,]\d{3})+|\d{5,12})\b/;
  const plainMatch = cleaned.match(plainVndRegex);
  if (plainMatch) {
    const digits = plainMatch[1].replace(/[.,]/g, '');
    const val = Number(digits);
    if (Number.isFinite(val) && val >= 10_000) {
      return { amount: Math.round(val), matchedText: plainMatch[0] };
    }
  }

  return { amount: null, matchedText: '' };
}

export function parseVietnameseDateToken(
  text: string,
  referenceDateISO: string,
): { dateISO: string | null; matchedText: string } {
  const raw = String(text ?? '');
  const ascii = stripViDiacritics(raw);

  if (/\b(hom nay|hnay|today)\b/.test(ascii)) {
    return { dateISO: referenceDateISO, matchedText: 'hôm nay' };
  }
  if (/\b(hom qua|hqua|yesterday)\b/.test(ascii)) {
    return { dateISO: addDaysISO(referenceDateISO, -1), matchedText: 'hôm qua' };
  }
  if (/\b(ngay mai|mai|tomorrow)\b/.test(ascii)) {
    return { dateISO: addDaysISO(referenceDateISO, 1), matchedText: 'ngày mai' };
  }

  // ISO YYYY-MM-DD
  const isoMatch = raw.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return { dateISO: `${y}-${pad2(m)}-${pad2(d)}`, matchedText: isoMatch[0] };
    }
  }

  // VN DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = raw.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2}|\d{2})\b/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const rawY = Number(dmyMatch[3]);
    const y = rawY < 100 ? 2000 + rawY : rawY;
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return { dateISO: `${y}-${pad2(m)}-${pad2(d)}`, matchedText: dmyMatch[0] };
    }
  }

  // VN DD/MM (assume reference year)
  const dmMatch = raw.match(/\b(\d{1,2})[/-](\d{1,2})\b/);
  if (dmMatch) {
    const d = Number(dmMatch[1]);
    const m = Number(dmMatch[2]);
    const refYear = Number(referenceDateISO.slice(0, 4)) || 2026;
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return { dateISO: `${refYear}-${pad2(m)}-${pad2(d)}`, matchedText: dmMatch[0] };
    }
  }

  return { dateISO: null, matchedText: '' };
}

export function parseVietnameseYieldPct(text: string): {
  yieldPct: number | null;
  matchedText: string;
} {
  const pctMatch = text.match(/(\d{1,2}(?:[.,]\d{1,2})?)\s*%(?:\s*\/\s*n[aă]m)?/i);
  if (pctMatch) {
    const val = Number(pctMatch[1].replace(',', '.'));
    if (Number.isFinite(val) && val >= 0 && val <= 100) {
      return { yieldPct: Math.round(val * 100) / 100, matchedText: pctMatch[0] };
    }
  }

  const labelMatch = text.match(/(?:l[aã]i\s*su[aấ]t|l[oợ]i\s*su[aấ]t|ls|l[aã]i)\s*[:=]?\s*(\d{1,2}(?:[.,]\d{1,2})?)\b/i);
  if (labelMatch) {
    const val = Number(labelMatch[1].replace(',', '.'));
    if (Number.isFinite(val) && val >= 0 && val <= 100) {
      return { yieldPct: Math.round(val * 100) / 100, matchedText: labelMatch[0] };
    }
  }

  return { yieldPct: null, matchedText: '' };
}

export function parseVietnameseTenor(text: string): {
  months: number | null;
  days: number | null;
  matchedText: string;
} {
  const monthMatch = text.match(/\b(\d{1,2})\s*(?:th[aá]ng|thg|t)\b/i);
  if (monthMatch) {
    const m = Number(monthMatch[1]);
    if (m >= 1 && m <= 60) {
      return { months: m, days: null, matchedText: monthMatch[0] };
    }
  }

  const yearMatch = text.match(/\b(\d{1,2})\s*(?:n[aă]m)\b/i);
  if (yearMatch && !/%/.test(text.slice(Math.max(0, (yearMatch.index ?? 0) - 5), yearMatch.index ?? 0))) {
    const y = Number(yearMatch[1]);
    if (y >= 1 && y <= 10) {
      return { months: y * 12, days: null, matchedText: yearMatch[0] };
    }
  }

  const dayMatch = text.match(/\b(\d{1,3})\s*(?:ng[aà]y|ng)\b/i);
  if (dayMatch) {
    const d = Number(dayMatch[1]);
    if (d >= 1 && d <= 365) {
      return { months: null, days: d, matchedText: dayMatch[0] };
    }
  }

  return { months: null, days: null, matchedText: '' };
}

export function matchLegalEntityInText(
  text: string,
  entities: LegalEntity[],
): LegalEntity | null {
  const ascii = stripViDiacritics(text);
  if (!ascii || entities.length === 0) return null;

  // Build candidate alias tokens per entity (longest first for precision)
  const scored: Array<{ entity: LegalEntity; score: number }> = [];

  for (const entity of entities) {
    const aliases = new Set<string>();
    const idNorm = stripViDiacritics(entity.id);
    const codeNorm = stripViDiacritics(entity.code);
    const shortNorm = stripViDiacritics(entity.shortName);
    const nameNorm = stripViDiacritics(entity.name);

    if (idNorm) aliases.add(idNorm);
    if (codeNorm) aliases.add(codeNorm);
    if (shortNorm) aliases.add(shortNorm);
    if (nameNorm) aliases.add(nameNorm);

    // Strip leading "kna " or "cong ty " for concise human shorthand like "Holdings", "Capital", "Media", "Tech"
    const shortWithoutPrefix = shortNorm
      .replace(/^(kna|cong ty|cty|tnhh|co phan|cp)\s+/g, '')
      .trim();
    if (shortWithoutPrefix.length >= 3) aliases.add(shortWithoutPrefix);

    const codeSuffix = codeNorm.replace(/^kna[-_\s]*/i, '').trim();
    if (codeSuffix.length >= 3) aliases.add(codeSuffix);

    if (shortNorm.includes('capital') || codeNorm.includes('cap')) {
      aliases.add('kcap');
      aliases.add('k-capital');
      aliases.add('k capital');
      aliases.add('capital');
    }
    if (shortNorm.includes('holding') || codeNorm.includes('hold')) {
      aliases.add('holdings');
      aliases.add('holding');
    }

    let bestScore = 0;
    for (const alias of aliases) {
      if (!alias || alias.length < 2) continue;
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
      if (regex.test(ascii)) {
        bestScore = Math.max(bestScore, alias.length + (alias === shortNorm || alias === codeNorm ? 10 : 0));
      }
    }

    if (bestScore > 0) {
      scored.push({ entity, score: bestScore });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.entity ?? null;
}

const KNOWN_EXPENSE_CATEGORIES: Array<{
  category: string;
  costBehavior: ExpenseCostBehavior;
  defaultVendor?: string;
  keywords: string[];
}> = [
  {
    category: 'Điện nước & Tiện ích',
    costBehavior: 'variable',
    defaultVendor: 'EVN / Điện lực',
    keywords: ['tien dien', 'dien vp', 'dien van phong', 'evn', 'dien luc', 'tien nuoc', 'nuoc sach'],
  },
  {
    category: 'Thuê văn phòng & Mặt bằng',
    costBehavior: 'fixed',
    keywords: ['thue vp', 'thue van phong', 'mat bang', 'phi quan ly toa nha', 'tien thue nha', 'toa nha'],
  },
  {
    category: 'Viễn thông & Internet',
    costBehavior: 'fixed',
    keywords: ['internet', 'tien mang', 'wifi', 'vnpt', 'viettel', 'fpt telecom', 'cuoc dien thoai', 'tong dai'],
  },
  {
    category: 'Phần mềm & Bản quyền',
    costBehavior: 'fixed',
    keywords: [
      'phan mem',
      'saas',
      'google workspace',
      'microsoft',
      'office 365',
      'zoom',
      'slack',
      'adobe',
      'canva',
      'chatgpt',
      'misa',
      'hoa don dien tu',
      'domain',
      'hosting',
      'server',
      'cloud',
    ],
  },
  {
    category: 'Hành chính & Văn phòng phẩm',
    costBehavior: 'variable',
    keywords: ['vpp', 'van phong pham', 'tap vu', 've sinh', 'nuoc uong', 'lavie', 'tra ca phe', 'in an', 'chuyen phat'],
  },
  {
    category: 'Nhân sự & Phúc lợi',
    costBehavior: 'fixed',
    keywords: ['luong', 'bhxh', 'bao hiem', 'phu cap', 'com trua', 'gui xe', 'phuc loi', 'cong doan'],
  },
  {
    category: 'Tiếp khách & Công tác',
    costBehavior: 'variable',
    keywords: ['tiep khach', 'cong tac', 've may bay', 'khach san', 'taxi', 'grab', 'an uong', 'xang xe'],
  },
  {
    category: 'Marketing & Truyền thông',
    costBehavior: 'variable',
    keywords: ['marketing', 'quang cao', 'facebook ads', 'google ads', 'tiktok ads', 'pr', 'su kien'],
  },
  {
    category: 'Thuế, Phí & Pháp lý',
    costBehavior: 'fixed',
    keywords: ['thue mon bai', 'thue gtgt', 'kiem toan', 'tu van phap ly', 'cong chung', 'chu ky so', 'le phi'],
  },
];

const KNOWN_VENDORS: Array<{ canonical: string; aliases: string[] }> = [
  { canonical: 'EVN', aliases: ['evn', 'dien luc'] },
  { canonical: 'VNPT', aliases: ['vnpt'] },
  { canonical: 'Viettel', aliases: ['viettel'] },
  { canonical: 'FPT Telecom', aliases: ['fpt'] },
  { canonical: 'MISA', aliases: ['misa'] },
  { canonical: 'Google Workspace', aliases: ['google workspace', 'google'] },
  { canonical: 'Microsoft', aliases: ['microsoft', 'office 365', 'o365'] },
  { canonical: 'LaVie', aliases: ['lavie'] },
  { canonical: 'Grab', aliases: ['grab'] },
  { canonical: 'VNPost / Giao hàng', aliases: ['vnpost', 'ghn', 'ghtk', 'viettel post'] },
];

const KNOWN_INSTITUTIONS: Array<{ canonical: string; aliases: string[] }> = [
  { canonical: 'Vietcombank (VCB)', aliases: ['vcb', 'vietcombank'] },
  { canonical: 'Techcombank (TCB)', aliases: ['tcb', 'techcombank'] },
  { canonical: 'MBBank (MB)', aliases: ['mbbank', 'mb bank', 'mb'] },
  { canonical: 'ACB', aliases: ['acb', 'a chau'] },
  { canonical: 'BIDV', aliases: ['bidv'] },
  { canonical: 'VietinBank (CTG)', aliases: ['vietinbank', 'vietin', 'ctg'] },
  { canonical: 'VPBank', aliases: ['vpbank', 'vpb'] },
  { canonical: 'TPBank', aliases: ['tpbank', 'tpb'] },
  { canonical: 'HDBank', aliases: ['hdbank', 'hdb'] },
  { canonical: 'Sacombank (STB)', aliases: ['sacombank', 'stb'] },
  { canonical: 'VIB', aliases: ['vib'] },
  { canonical: 'MSB', aliases: ['msb'] },
  { canonical: 'OCB', aliases: ['ocb'] },
  { canonical: 'SHB', aliases: ['shb'] },
  { canonical: 'VCBF', aliases: ['vcbf'] },
  { canonical: 'TCBS / Techcom Capital', aliases: ['tcbs', 'tcbf', 'techcom capital'] },
  { canonical: 'VinaCapital', aliases: ['vinacapital', 'vina capital'] },
  { canonical: 'Dragon Capital', aliases: ['dragon capital', 'dcds', 'dcbf'] },
  { canonical: 'SSI / SSIAM', aliases: ['ssiam', 'ssi'] },
  { canonical: 'VNDirect', aliases: ['vndirect', 'vnd'] },
];

function matchInstitutionInText(text: string): string {
  const ascii = stripViDiacritics(text);
  for (const inst of KNOWN_INSTITUTIONS) {
    for (const alias of inst.aliases) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(ascii)) {
        return inst.canonical;
      }
    }
  }
  return '';
}

function matchVendorInText(text: string, existingExpenses: ExpenseRecord[]): string {
  const ascii = stripViDiacritics(text);

  // 1. Check existing KNA recurring vendors first (exact word match)
  const seen = new Set<string>();
  for (const exp of existingExpenses) {
    const v = exp.vendor?.trim();
    if (!v || v.length < 2) continue;
    const vAscii = stripViDiacritics(v);
    if (seen.has(vAscii)) continue;
    seen.add(vAscii);
    const escaped = vAscii.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(ascii)) {
      return v;
    }
  }

  // 2. Built-in Vietnamese recurring utility/SaaS vendors
  for (const item of KNOWN_VENDORS) {
    for (const alias of item.aliases) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(ascii)) {
        return item.canonical;
      }
    }
  }

  // 3. Explicit "ncc ..." or "cho ..."
  const explicitVendor = text.match(/(?:ncc|nhà cung cấp|cho bên)\s*[:=-]?\s*([A-Za-zÀ-ỹ0-9 &.-]{2,40})/i);
  if (explicitVendor) {
    return normalizeSpacing(explicitVendor[1]);
  }

  return '';
}

function matchExpenseCategory(text: string): {
  category: string;
  costBehavior: ExpenseCostBehavior;
  defaultVendor?: string;
} | null {
  const ascii = stripViDiacritics(text);
  for (const entry of KNOWN_EXPENSE_CATEGORIES) {
    if (entry.keywords.some((kw) => ascii.includes(kw))) {
      return {
        category: entry.category,
        costBehavior: entry.costBehavior,
        defaultVendor: entry.defaultVendor,
      };
    }
  }
  return null;
}

function matchAssetClass(text: string): InvestmentAssetClass | '' {
  const ascii = stripViDiacritics(text);
  if (
    /\b(gui|tiet kiem|stk|ky han|so tiet kiem|chung chi tien gui|term deposit|cd)\b/.test(ascii)
  ) {
    return 'term_deposit';
  }
  if (/\b(trai phieu|bond|tp)\b/.test(ascii)) {
    return 'bond';
  }
  if (/\b(ccq|chung chi quy|quy mo|quy dau tu|co phieu|etf|vcbf|tcbf|dcds|dcbf)\b/.test(ascii)) {
    return 'equity_fund';
  }
  if (/\b(gop von|du an|hop tac dau tu|project)\b/.test(ascii)) {
    return 'capital_project';
  }
  return '';
}

function cleanExpenseDescription(
  rawText: string,
  removedTokens: string[],
  entity: LegalEntity | null,
): string {
  let desc = rawText.trim();
  // Remove leading command verb
  desc = desc.replace(/^(?:chi|tt|thanh\s*to[aá]n|tr[aả]\s*ti[eề]n|v[uừ]a\s*chi|m[oớ]i\s*chi|v[uừ]a\s*chuy[eể]n|v[uừ]a\s*ck)\b/i, '');
  for (const token of removedTokens) {
    if (!token) continue;
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    desc = desc.replace(new RegExp(escaped, 'gi'), ' ');
  }
  if (entity) {
    const entTokens = [entity.shortName, entity.code, entity.id, entity.shortName.replace(/^KNA\s+/i, '')];
    for (const et of entTokens) {
      if (!et || et.length < 3) continue;
      const escaped = et.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      desc = desc.replace(new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`, 'gi'), ' ');
    }
  }
  desc = desc
    .replace(/\b(h[aà]ng\s*th[aá]ng|h[aà]ng\s*qu[yý]|h[aà]ng\s*tu[aầ]n|h[aà]ng\s*n[aă]m|th[aá]ng\s*n[aà]y|th[aá]ng|qu[yý]|tu[aầ]n|đ[iị]nh\s*k[yỳ]|m[oộ]t\s*l[aầ]n|ch[uư]a\s*chi|đ[aã]\s*chi|ngo[aà]i\s*k[eế]\s*ho[aạ]ch)\b/gi, ' ')
    .replace(/[,;|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (desc.length < 2) return '';
  return desc.charAt(0).toUpperCase() + desc.slice(1);
}

export function buildAssetClassLabel(assetClass: InvestmentAssetClass | ''): string {
  switch (assetClass) {
    case 'term_deposit':
      return 'Tiền gửi kỳ hạn';
    case 'bond':
      return 'Trái phiếu';
    case 'equity_fund':
      return 'Quỹ mở & Cổ phiếu';
    case 'capital_project':
      return 'Góp vốn dự án';
    default:
      return 'Chưa chọn loại tài sản';
  }
}

export function parseQuickEntryByRules(params: {
  message: string;
  currentDraft: QuickEntryDraft | null;
  preferredMode: QuickEntryMode;
  entities: LegalEntity[];
  referenceDateISO: string;
  existingExpenses?: ExpenseRecord[];
}): QuickEntryParseResult {
  const { message, currentDraft, preferredMode, entities, referenceDateISO, existingExpenses = [] } = params;
  const trimmed = normalizeSpacing(message);
  const ascii = stripViDiacritics(trimmed);

  // If continuing an incomplete draft, keep its mode unless user explicitly starts a fresh opposite command
  let mode: QuickEntryMode = currentDraft ? currentDraft.mode : detectEntryModeFromText(trimmed, preferredMode);
  if (currentDraft && /^(dt|dau tu)\b/.test(ascii)) mode = 'investment';
  if (currentDraft && /^(chi)\b/.test(ascii)) mode = 'expense';

  const highlights: string[] = [];
  const entityMatch = matchLegalEntityInText(trimmed, entities);
  const amountResult = parseVietnameseShorthandAmount(trimmed);
  const dateResult = parseVietnameseDateToken(trimmed, referenceDateISO);

  if (mode === 'expense') {
    const base: QuickExpenseDraft =
      currentDraft && currentDraft.mode === 'expense'
        ? { ...currentDraft }
        : createEmptyExpenseDraft(referenceDateISO);

    if (entityMatch) {
      base.entityId = entityMatch.id;
      highlights.push(`Pháp nhân: ${entityMatch.shortName}`);
    }
    if (amountResult.amount !== null) {
      base.amount = amountResult.amount;
      highlights.push(`Số tiền: ${amountResult.amount.toLocaleString('vi-VN')} đ`);
    }
    if (dateResult.dateISO) {
      base.incurredDate = dateResult.dateISO;
      base.dueDate = dateResult.dateISO;
      highlights.push(`Ngày: ${dateResult.dateISO}`);
    }

    // Recurrence detection
    if (/\b(hang tuan|moi tuan|tuan)\b/.test(ascii)) {
      base.recurrenceType = 'recurring';
      base.recurrenceCycle = 'Hàng tuần';
      highlights.push('Chu kỳ: Hàng tuần');
    } else if (/\b(hang quy|moi quy|quy)\b/.test(ascii)) {
      base.recurrenceType = 'recurring';
      base.recurrenceCycle = 'Hàng quý';
      highlights.push('Chu kỳ: Hàng quý');
    } else if (/\b(hang nam|moi nam|thuong nien)\b/.test(ascii)) {
      base.recurrenceType = 'recurring';
      base.recurrenceCycle = 'Hàng năm';
      highlights.push('Chu kỳ: Hàng năm');
    } else if (/\b(mot lan|phat sinh le|dot xuat)\b/.test(ascii)) {
      base.recurrenceType = 'one_off';
      base.recurrenceCycle = '';
      highlights.push('Kiểu: Phát sinh một lần');
    } else if (/\b(hang thang|thang nay|dinh ky|thang)\b/.test(ascii)) {
      base.recurrenceType = 'recurring';
      base.recurrenceCycle = 'Hàng tháng';
    }

    if (/\b(ngoai ke hoach|phat sinh ngoai|dot xuat)\b/.test(ascii)) {
      base.planType = 'unplanned';
    }
    if (/\b(chua chi|du kien|sap chi|len lich|hen chi)\b/.test(ascii)) {
      base.paidNow = false;
      highlights.push('Trạng thái: Lên lịch chưa chi');
    } else if (/\b(da chi|vua chi|moi chi|da thanh toan|vua ck|vua chuyen)\b/.test(ascii)) {
      base.paidNow = true;
    }

    const matchedVendor = matchVendorInText(trimmed, existingExpenses);
    if (matchedVendor) {
      base.vendor = matchedVendor;
      highlights.push(`Nhà cung cấp: ${matchedVendor}`);
    }

    const catMatch = matchExpenseCategory(trimmed);
    if (catMatch) {
      base.category = catMatch.category;
      base.costBehavior = catMatch.costBehavior;
      if (!base.vendor && catMatch.defaultVendor) {
        base.vendor = catMatch.defaultVendor;
      }
      highlights.push(`Nhóm: ${catMatch.category}`);
    }

    const cleanedDesc = cleanExpenseDescription(
      trimmed,
      [amountResult.matchedText, dateResult.matchedText],
      entityMatch,
    );
    if (cleanedDesc && (!base.description || !currentDraft)) {
      base.description = cleanedDesc;
    } else if (cleanedDesc && currentDraft && !base.vendor && cleanedDesc.length <= 60) {
      // Short follow-up reply when vendor/description was missing
      if (!base.description) base.description = cleanedDesc;
      else if (!base.vendor) base.vendor = cleanedDesc;
    }

    if (!base.vendor && base.description) {
      base.vendor = base.description.slice(0, 60);
    }
    if (!base.category) {
      base.category = 'Chi phí vận hành thường xuyên';
    }

    return finalizeParseResult(base, 'expense', entities, highlights, 'rules');
  }

  // Investment mode
  const base: QuickInvestmentDraft =
    currentDraft && currentDraft.mode === 'investment'
      ? { ...currentDraft }
      : createEmptyInvestmentDraft(referenceDateISO);

  if (entityMatch) {
    base.entityId = entityMatch.id;
    highlights.push(`Pháp nhân: ${entityMatch.shortName}`);
  }
  if (amountResult.amount !== null) {
    base.principalAmount = amountResult.amount;
    highlights.push(`Vốn gốc: ${amountResult.amount.toLocaleString('vi-VN')} đ`);
  }
  if (dateResult.dateISO) {
    base.startDate = dateResult.dateISO;
    highlights.push(`Ngày giải ngân: ${dateResult.dateISO}`);
  }

  const assetClass = matchAssetClass(trimmed);
  if (assetClass) {
    base.assetClass = assetClass;
    highlights.push(`Loại tài sản: ${buildAssetClassLabel(assetClass)}`);
  }

  const inst = matchInstitutionInText(trimmed);
  if (inst) {
    base.institution = inst;
    highlights.push(`Tổ chức: ${inst}`);
  }

  const yieldRes = parseVietnameseYieldPct(trimmed);
  if (yieldRes.yieldPct !== null) {
    base.expectedYieldPct = yieldRes.yieldPct;
    highlights.push(`Lợi suất: ${yieldRes.yieldPct}%/năm`);
  }

  const tenor = parseVietnameseTenor(trimmed);
  if (tenor.months !== null) {
    base.tenorMonths = tenor.months;
    base.tenorDays = null;
    base.maturityDate = addMonthsISO(
      base.startDate || referenceDateISO,
      tenor.months,
      'end_of_month_clamp',
    );
    if (!base.assetClass) base.assetClass = 'term_deposit';
    highlights.push(`Kỳ hạn: ${tenor.months} tháng (đáo hạn ${base.maturityDate})`);
  } else if (tenor.days !== null) {
    base.tenorDays = tenor.days;
    base.tenorMonths = null;
    base.maturityDate = addDaysISO(base.startDate || referenceDateISO, tenor.days);
    if (!base.assetClass) base.assetClass = 'term_deposit';
    highlights.push(`Kỳ hạn: ${tenor.days} ngày (đáo hạn ${base.maturityDate})`);
  } else if (dateResult.dateISO && base.tenorMonths) {
    base.maturityDate = addMonthsISO(base.startDate, base.tenorMonths, 'end_of_month_clamp');
  }

  if (/\b(rut goc|rut ve|thu hoi|khong tai tuc)\b/.test(ascii)) {
    base.maturityAction = 'withdraw';
    base.createMaturityCashflow = true;
    highlights.push('Đáo hạn: Rút gốc về tiền mặt');
  } else if (/\b(tai tuc|gui tiep|quay vong|rollover)\b/.test(ascii)) {
    base.maturityAction = 'rollover';
    base.createMaturityCashflow = false;
    highlights.push('Đáo hạn: Tái tục gốc');
  } else if (base.assetClass === 'equity_fund') {
    base.maturityAction = 'none';
  }

  // Auto-generate clean descriptive name if not set
  if (!base.name || !currentDraft) {
    const parts: string[] = [];
    if (base.assetClass) parts.push(buildAssetClassLabel(base.assetClass));
    if (base.institution) parts.push(base.institution);
    if (base.tenorMonths) parts.push(`${base.tenorMonths} tháng`);
    else if (base.tenorDays) parts.push(`${base.tenorDays} ngày`);
    if (parts.length >= 2) {
      base.name = parts.join(' · ');
    }
  }

  // If user is replying to fill missing institution as plain short text
  if (currentDraft && !base.institution && !entityMatch && amountResult.amount === null && yieldRes.yieldPct === null && tenor.months === null && trimmed.length >= 2 && trimmed.length <= 50 && !assetClass) {
    base.institution = trimmed;
    highlights.push(`Tổ chức: ${trimmed}`);
  }

  if (!base.name && base.assetClass && base.institution) {
    base.name = `${buildAssetClassLabel(base.assetClass)} · ${base.institution}${base.tenorMonths ? ` · ${base.tenorMonths} tháng` : ''}`;
  }

  return finalizeParseResult(base, 'investment', entities, highlights, 'rules');
}

export function evaluateDraftMissingFields(
  draft: QuickEntryDraft,
  entities: LegalEntity[],
): MissingFieldDescriptor[] {
  const missing: MissingFieldDescriptor[] = [];

  if (draft.mode === 'expense') {
    if (draft.amount === null || draft.amount <= 0) {
      missing.push({
        field: 'amount',
        label: 'Số tiền chi',
        prompt: 'Số tiền khoản chi là bao nhiêu? (VD: 4.5tr, 350k)',
        suggestions: [],
      });
    }
    if (!draft.entityId) {
      missing.push({
        field: 'entityId',
        label: 'Pháp nhân chịu chi',
        prompt: 'Khoản chi này thuộc pháp nhân nào?',
        suggestions: entities.map((e) => ({
          label: e.shortName,
          value: e.shortName,
          patch: { entityId: e.id },
        })),
      });
    }
    if (!draft.description.trim() && !draft.vendor.trim()) {
      missing.push({
        field: 'description',
        label: 'Nội dung / Nhà cung cấp',
        prompt: 'Nội dung khoản chi hoặc tên nhà cung cấp là gì? (VD: Tiền điện EVN, Thuê văn phòng)',
        suggestions: [
          {
            label: 'Tiền điện văn phòng (EVN)',
            value: 'Tiền điện văn phòng EVN',
            patch: { description: 'Tiền điện văn phòng', vendor: 'EVN', category: 'Điện nước & Tiện ích' },
          },
          {
            label: 'Internet / Viễn thông (VNPT)',
            value: 'Internet VNPT',
            patch: { description: 'Cước Internet văn phòng', vendor: 'VNPT', category: 'Viễn thông & Internet' },
          },
          {
            label: 'Thuê văn phòng',
            value: 'Thuê văn phòng',
            patch: { description: 'Tiền thuê văn phòng', vendor: 'Ban quản lý tòa nhà', category: 'Thuê văn phòng & Mặt bằng' },
          },
        ],
      });
    }
    return missing;
  }

  // Investment required fields
  if (draft.principalAmount === null || draft.principalAmount <= 0) {
    missing.push({
      field: 'principalAmount',
      label: 'Số tiền đầu tư (Vốn gốc)',
      prompt: 'Số tiền giải ngân đầu tư là bao nhiêu? (VD: 500tr, 1.2 tỷ)',
      suggestions: [],
    });
  }
  if (!draft.assetClass) {
    missing.push({
      field: 'assetClass',
      label: 'Loại tài sản đầu tư',
      prompt: 'Đây là kênh đầu tư nào?',
      suggestions: [
        { label: 'Tiền gửi kỳ hạn', value: 'Tiền gửi kỳ hạn', patch: { assetClass: 'term_deposit' } },
        { label: 'Trái phiếu', value: 'Trái phiếu', patch: { assetClass: 'bond' } },
        { label: 'Quỹ mở & Cổ phiếu', value: 'Quỹ mở & Cổ phiếu', patch: { assetClass: 'equity_fund', maturityAction: 'none' } },
        { label: 'Góp vốn dự án', value: 'Góp vốn dự án', patch: { assetClass: 'capital_project' } },
      ],
    });
  }
  if (!draft.institution.trim()) {
    missing.push({
      field: 'institution',
      label: 'Ngân hàng / Tổ chức phát hành',
      prompt: 'Khoản đầu tư gửi/mua tại ngân hàng hoặc tổ chức nào?',
      suggestions: [
        { label: 'Vietcombank (VCB)', value: 'Vietcombank (VCB)', patch: { institution: 'Vietcombank (VCB)' } },
        { label: 'Techcombank (TCB)', value: 'Techcombank (TCB)', patch: { institution: 'Techcombank (TCB)' } },
        { label: 'MBBank (MB)', value: 'MBBank (MB)', patch: { institution: 'MBBank (MB)' } },
        { label: 'ACB', value: 'ACB', patch: { institution: 'ACB' } },
        { label: 'VCBF', value: 'VCBF', patch: { institution: 'VCBF' } },
      ],
    });
  }
  if (!draft.entityId) {
    missing.push({
      field: 'entityId',
      label: 'Pháp nhân đầu tư',
      prompt: 'Khoản đầu tư này sử dụng tiền nhàn rỗi của pháp nhân nào?',
      suggestions: entities.map((e) => ({
        label: e.shortName,
        value: e.shortName,
        patch: { entityId: e.id },
      })),
    });
  }
  if (draft.assetClass === 'term_deposit' && !draft.maturityDate) {
    missing.push({
      field: 'maturityDate',
      label: 'Kỳ hạn / Ngày đáo hạn',
      prompt: 'Tiền gửi kỳ hạn này kỳ hạn bao lâu? (VD: 1 tháng, 3 tháng, 6 tháng)',
      suggestions: [
        { label: '1 tháng', value: '1 tháng', patch: { tenorMonths: 1, maturityDate: addMonthsISO(draft.startDate, 1, 'end_of_month_clamp') } },
        { label: '3 tháng', value: '3 tháng', patch: { tenorMonths: 3, maturityDate: addMonthsISO(draft.startDate, 3, 'end_of_month_clamp') } },
        { label: '6 tháng', value: '6 tháng', patch: { tenorMonths: 6, maturityDate: addMonthsISO(draft.startDate, 6, 'end_of_month_clamp') } },
        { label: '12 tháng', value: '12 tháng', patch: { tenorMonths: 12, maturityDate: addMonthsISO(draft.startDate, 12, 'end_of_month_clamp') } },
      ],
    });
  }
  if (draft.expectedYieldPct === null && (draft.assetClass === 'term_deposit' || draft.assetClass === 'bond')) {
    missing.push({
      field: 'expectedYieldPct',
      label: 'Lãi suất / Lợi suất kỳ vọng (%/năm)',
      prompt: 'Lãi suất kỳ vọng là bao nhiêu %/năm? (VD: 5.2%)',
      suggestions: [
        { label: '4.8%/năm', value: '4.8%', patch: { expectedYieldPct: 4.8 } },
        { label: '5.2%/năm', value: '5.2%', patch: { expectedYieldPct: 5.2 } },
        { label: '5.8%/năm', value: '5.8%', patch: { expectedYieldPct: 5.8 } },
        { label: '6.5%/năm', value: '6.5%', patch: { expectedYieldPct: 6.5 } },
      ],
    });
  }

  return missing;
}

export function finalizeParseResult(
  draft: QuickEntryDraft,
  detectedMode: QuickEntryMode,
  entities: LegalEntity[],
  extractedHighlights: string[],
  parsedBy: 'rules' | 'gemini_hybrid',
  customMessage?: string,
): QuickEntryParseResult {
  // Keep investment name synced with assetClass + institution + tenor
  if (draft.mode === 'investment') {
    if (!draft.name && draft.assetClass && draft.institution) {
      draft.name = `${buildAssetClassLabel(draft.assetClass)} · ${draft.institution}${
        draft.tenorMonths ? ` · ${draft.tenorMonths} tháng` : draft.tenorDays ? ` · ${draft.tenorDays} ngày` : ''
      }`;
    }
  }

  const missingFields = evaluateDraftMissingFields(draft, entities);
  const isComplete = missingFields.length === 0;

  let assistantMessage = customMessage?.trim() || '';
  if (!assistantMessage) {
    if (isComplete) {
      assistantMessage =
        draft.mode === 'expense'
          ? 'Đã đọc đủ thông tin khoản chi thường xuyên. Bạn kiểm tra nhanh phiếu tóm tắt bên dưới rồi bấm Xác nhận & Lưu.'
          : 'Đã đọc đủ thông tin khoản đầu tư tiền nhàn rỗi. Bạn rà soát phiếu tóm tắt và đối chiếu hạn mức bên dưới rồi bấm Xác nhận & Lưu.';
    } else {
      const missingLabels = missingFields.map((m) => m.label).join(', ');
      assistantMessage = `Mình đã điền sẵn phần bạn vừa nhắn. Còn thiếu ${missingFields.length} mục (${missingLabels}). ${missingFields[0].prompt}`;
    }
  }

  return {
    draft,
    detectedMode,
    missingFields,
    isComplete,
    assistantMessage,
    extractedHighlights,
    parsedBy,
  };
}

export function applyPatchToDraft(
  draft: QuickEntryDraft,
  patch: Record<string, unknown>,
  entities: LegalEntity[],
): QuickEntryParseResult {
  const next = { ...draft, ...patch } as QuickEntryDraft;
  if (next.mode === 'investment') {
    if (typeof patch.tenorMonths === 'number' && patch.tenorMonths > 0) {
      next.maturityDate = addMonthsISO(next.startDate, patch.tenorMonths, 'end_of_month_clamp');
    }
    if (next.assetClass && next.institution) {
      next.name = `${buildAssetClassLabel(next.assetClass)} · ${next.institution}${
        next.tenorMonths ? ` · ${next.tenorMonths} tháng` : next.tenorDays ? ` · ${next.tenorDays} ngày` : ''
      }`;
    }
  }
  return finalizeParseResult(next, next.mode, entities, [], 'rules');
}

export function buildRecurringExpenseTemplates(
  existingExpenses: ExpenseRecord[],
  entities: LegalEntity[],
): RecurringExpenseTemplate[] {
  const defaultEntity = entities[0];
  const entityShort = defaultEntity?.shortName.replace(/^KNA\s+/i, '') || 'Holdings';

  const defaults: RecurringExpenseTemplate[] = [
    {
      id: 'tpl-electric',
      label: 'Tiền điện VP (EVN)',
      commandText: `chi 4.5tr tiền điện văn phòng EVN ${entityShort} tháng`,
      vendor: 'EVN',
      category: 'Điện nước & Tiện ích',
      defaultCycle: 'Hàng tháng',
      sampleAmount: 4_500_000,
      entityId: defaultEntity?.id,
    },
    {
      id: 'tpl-rent',
      label: 'Thuê văn phòng',
      commandText: `chi 25tr thuê văn phòng ${entityShort} tháng`,
      vendor: 'Ban quản lý tòa nhà',
      category: 'Thuê văn phòng & Mặt bằng',
      defaultCycle: 'Hàng tháng',
      sampleAmount: 25_000_000,
      entityId: defaultEntity?.id,
    },
    {
      id: 'tpl-internet',
      label: 'Internet VNPT',
      commandText: `chi 2.8tr internet VNPT ${entityShort} tháng`,
      vendor: 'VNPT',
      category: 'Viễn thông & Internet',
      defaultCycle: 'Hàng tháng',
      sampleAmount: 2_800_000,
      entityId: defaultEntity?.id,
    },
    {
      id: 'tpl-saas',
      label: 'Phần mềm Google/MISA',
      commandText: `chi 3.2tr phần mềm Google Workspace ${entityShort} tháng`,
      vendor: 'Google Workspace',
      category: 'Phần mềm & Bản quyền',
      defaultCycle: 'Hàng tháng',
      sampleAmount: 3_200_000,
      entityId: defaultEntity?.id,
    },
  ];

  // Enrich with top recurring items already present in the company's real expenses
  const recurringFromLedger = existingExpenses
    .filter((e) => e.recurrenceType === 'recurring' && e.vendor && (e.plannedAmount > 0 || e.actualPaidAmount > 0))
    .slice(0, 3)
    .map((e, idx): RecurringExpenseTemplate => {
      const ent = entities.find((item) => item.id === e.entityId);
      const entTag = ent?.shortName.replace(/^KNA\s+/i, '') || entityShort;
      const amt = e.incurredAmount || e.plannedAmount || e.actualPaidAmount;
      const amtLabel = amt >= 1_000_000 ? `${+(amt / 1_000_000).toFixed(2)}tr` : `${Math.round(amt / 1000)}k`;
      return {
        id: `ledger-tpl-${idx}-${e.id}`,
        label: `${e.vendor} (${amtLabel})`,
        commandText: `chi ${amtLabel} ${e.description || e.category} ${e.vendor} ${entTag} ${e.recurrenceCycle || 'tháng'}`,
        vendor: e.vendor,
        category: e.category,
        defaultCycle: e.recurrenceCycle || 'Hàng tháng',
        sampleAmount: amt,
        entityId: e.entityId,
      };
    });

  return recurringFromLedger.length > 0 ? [...recurringFromLedger, ...defaults.slice(0, 2)] : defaults;
}

/**
 * Map a saved ExpenseRecord strictly onto the existing columns of the target Google Sheet tab.
 * NEVER adds, renames, or alters any column headers.
 */
export function buildExpenseSheetRowForHeaders(
  headers: string[],
  record: ExpenseRecord,
  entities: LegalEntity[],
): { rowValues: string[]; mappedColumns: string[]; tsvLine: string } {
  const normalizedHeaders = headers.map((h) => String(h ?? '').trim().normalize('NFC').toLowerCase().replace(/\s+/g, ' '));
  const rowValues = new Array<string>(headers.length).fill('');
  const mappedColumns: string[] = [];

  const entity = entities.find((e) => e.id === record.entityId);
  const entityLabel = entity?.shortName || entity?.code || record.entityId;

  const setByCandidates = (candidates: string[], value: string, exclude: string[] = []) => {
    if (!value && value !== '0') return;
    const isExcl = (h: string) => exclude.some((ex) => h.includes(ex));
    let idx = -1;
    for (const cand of candidates) {
      idx = normalizedHeaders.findIndex((h) => !isExcl(h) && h === cand);
      if (idx >= 0) break;
    }
    if (idx === -1) {
      idx = normalizedHeaders.findIndex((h) => !isExcl(h) && candidates.some((c) => h.includes(c)));
    }
    if (idx >= 0 && rowValues[idx] === '') {
      rowValues[idx] = value;
      mappedColumns.push(headers[idx]);
    }
  };

  setByCandidates(['mã khoản chi', 'ma khoan chi'], record.code);
  setByCandidates(['pháp nhân', 'phap nhan'], entityLabel);
  setByCandidates(['nhà cung cấp', 'đối tác', 'ncc'], record.vendor);
  setByCandidates(['nhóm chi phí', 'hạng mục', 'danh mục'], record.category);
  setByCandidates(['nội dung', 'diễn giải', 'mô tả'], record.description);
  setByCandidates(['ngày phát sinh'], record.incurredDate || record.dueDate);
  setByCandidates(['theo kế hoạch', 'kế hoạch'], record.planType === 'unplanned' ? 'Ngoài kế hoạch' : 'Theo kế hoạch');
  setByCandidates(['kiểu phát sinh', 'định kỳ'], record.recurrenceType === 'one_off' ? 'Một lần' : 'Định kỳ');
  setByCandidates(['chu kỳ lặp', 'chu kỳ'], record.recurrenceCycle || '');
  setByCandidates(['hành vi chi phí', 'cố định/biến đổi', 'cố định'], record.costBehavior === 'variable' ? 'Biến đổi' : 'Cố định');
  setByCandidates(['lý do ngoài kế hoạch'], record.unplannedReason || '');
  setByCandidates(['số dự kiến', 'dự kiến'], String(Math.round(record.plannedAmount)), ['ngày']);
  setByCandidates(['số phát sinh', 'hóa đơn'], String(Math.round(record.incurredAmount ?? record.plannedAmount)), ['ngày']);
  setByCandidates(['ngày dự kiến chi', 'hạn chi'], record.dueDate);
  setByCandidates(['xác nhận chưa chi'], record.confirmedUnpaid ? 'Có' : 'Không');
  setByCandidates(['đã chi lũy kế', 'đã chi'], String(Math.round(record.actualPaidAmount)), ['ngày']);
  setByCandidates(['ngày chi gần nhất'], record.latestPaymentDate || '');
  setByCandidates(['kna_row_id', 'kna row id', 'row_id', 'mã dòng kna'], record.knaRowId || '');

  const tsvLine = [
    record.code,
    entityLabel,
    record.vendor,
    record.category,
    record.description,
    record.incurredDate || record.dueDate,
    record.planType === 'unplanned' ? 'Ngoài kế hoạch' : 'Theo kế hoạch',
    record.recurrenceType === 'one_off' ? 'Một lần' : 'Định kỳ',
    record.recurrenceCycle || '',
    Math.round(record.plannedAmount),
    Math.round(record.actualPaidAmount),
    record.latestPaymentDate || '',
    record.knaRowId || '',
  ].join('\t');

  return { rowValues, mappedColumns, tsvLine };
}

/**
 * Map a saved InvestmentRecord strictly onto the existing columns of the target Google Sheet tab.
 * NEVER adds, renames, or alters any column headers.
 */
export function buildInvestmentSheetRowForHeaders(
  headers: string[],
  record: InvestmentRecord,
  entities: LegalEntity[],
): { rowValues: string[]; mappedColumns: string[]; tsvLine: string } {
  const normalizedHeaders = headers.map((h) => String(h ?? '').trim().normalize('NFC').toLowerCase().replace(/\s+/g, ' '));
  const rowValues = new Array<string>(headers.length).fill('');
  const mappedColumns: string[] = [];

  const entity = entities.find((e) => e.id === record.entityId);
  const entityLabel = entity?.shortName || entity?.code || record.entityId;
  const assetLabel = buildAssetClassLabel(record.assetClass);

  const setByCandidates = (candidates: string[], value: string, exclude: string[] = []) => {
    if (!value && value !== '0') return;
    const isExcl = (h: string) => exclude.some((ex) => h.includes(ex));
    let idx = -1;
    for (const cand of candidates) {
      idx = normalizedHeaders.findIndex((h) => !isExcl(h) && h === cand);
      if (idx >= 0) break;
    }
    if (idx === -1) {
      idx = normalizedHeaders.findIndex((h) => !isExcl(h) && candidates.some((c) => h.includes(c)));
    }
    if (idx >= 0 && rowValues[idx] === '') {
      rowValues[idx] = value;
      mappedColumns.push(headers[idx]);
    }
  };

  setByCandidates(['mã khoản', 'mã đầu tư', 'mã'], record.code, ['kna', 'dòng']);
  setByCandidates(['tên khoản', 'danh mục', 'tài sản'], record.name, ['loại']);
  setByCandidates(['pháp nhân', 'phap nhan'], entityLabel);
  setByCandidates(['loại tài sản', 'phân loại'], assetLabel);
  setByCandidates(['tổ chức', 'ngân hàng', 'đối tác'], record.institution);
  setByCandidates(['vốn gốc', 'giá vốn'], String(Math.round(record.principalAmount)));
  setByCandidates(['giá trị hiện tại', 'nav'], String(Math.round(record.currentValue)));
  setByCandidates(['lợi suất', 'lãi suất'], `${record.expectedYieldPct}%`);
  setByCandidates(['lãi thực nhận', 'thu nhập thực nhận'], String(Math.round(record.realizedIncome)));
  setByCandidates(['ngày giải ngân', 'ngày bắt đầu'], record.startDate);
  setByCandidates(['ngày đáo hạn', 'đáo hạn'], record.maturityDate || '');
  setByCandidates(['ghi chú', 'note'], record.note || '');
  setByCandidates(['kna_row_id', 'kna row id', 'row_id', 'mã dòng kna'], record.knaRowId || '');

  const tsvLine = [
    record.code,
    record.name,
    entityLabel,
    assetLabel,
    record.institution,
    Math.round(record.principalAmount),
    Math.round(record.currentValue),
    `${record.expectedYieldPct}%`,
    record.startDate,
    record.maturityDate || '',
    record.knaRowId || '',
  ].join('\t');

  return { rowValues, mappedColumns, tsvLine };
}

export function sanitizeCodeToken(raw: string, fallbackPrefix: string, dateISO: string): string {
  const normalized = normalizeCodeValue(raw).replace(/[^A-Z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  if (normalized.length >= 3 && normalized.length <= 64) return normalized;
  return `${fallbackPrefix}-${makeCodeSuffix(dateISO)}`;
}
