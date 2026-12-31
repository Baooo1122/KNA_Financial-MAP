import {
  CFO_EXTENSION_TAB_CATALOG,
  createEmptyCfoExtensionBundle,
  type CfoExtensionTabKey,
  type CfoSheetExtensionBundle,
  type CfoSourceFileKey,
  type CfoTabDetectionEntry,
  type ContractPipelineSupplement,
  type ExpenseAllocationRecord,
  type ExpenseBudgetRecord,
  type ForecastHistoryRecord,
  type FundHandoverRecord,
  type FundPlanRecord,
  type FundReconciliationRecord,
  type HandoverReconciliationRecord,
  type ReceiptAdjustmentRecord,
  type RestrictedCashRecord,
} from '../domain/cfoExtensions.ts';
import {
  parseFinancialNumber,
  parseGoogleSheetUrl,
  parseStrictDateCell,
} from '../domain/engine.ts';
import { fetchWithRetryBackoff } from '../domain/syncReliability.ts';
import type { LegalEntity } from '../domain/types.ts';

function normText(raw: string): string {
  return String(raw ?? '')
    .trim()
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function stripDiacritics(raw: string): string {
  return normText(raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

function findCol(headers: string[], candidates: string[], exclude: string[] = []): number {
  const normHeaders = headers.map(normText);
  const asciiHeaders = headers.map(stripDiacritics);
  const normExcl = exclude.map(stripDiacritics);
  const isExcluded = (idx: number) =>
    normExcl.some((ex) => asciiHeaders[idx].includes(ex));

  for (const cand of candidates) {
    const nCand = normText(cand);
    const aCand = stripDiacritics(cand);
    const exact = normHeaders.findIndex(
      (h, idx) => !isExcluded(idx) && (h === nCand || asciiHeaders[idx] === aCand),
    );
    if (exact >= 0) return exact;
  }
  for (const cand of candidates) {
    const aCand = stripDiacritics(cand);
    const partial = asciiHeaders.findIndex((h, idx) => !isExcluded(idx) && h.includes(aCand));
    if (partial >= 0) return partial;
  }
  return -1;
}

function isBlankOrTotalRow(cells: string[] | undefined): boolean {
  if (!cells || cells.every((c) => !String(c ?? '').trim())) return true;
  const first = cells.find((c) => String(c ?? '').trim().length > 0);
  if (!first) return true;
  const a = stripDiacritics(first);
  return a === 'tong' || a === 'tong cong' || a === 'total' || a.startsWith('tong cong');
}

function resolveEntityIdLenient(raw: string, entities: LegalEntity[]): string {
  const cleaned = stripDiacritics(raw);
  if (cleaned) {
    const exact = entities.find(
      (e) =>
        stripDiacritics(e.id) === cleaned ||
        stripDiacritics(e.code) === cleaned ||
        stripDiacritics(e.shortName) === cleaned ||
        stripDiacritics(e.name) === cleaned,
    );
    if (exact) return exact.id;
    const partial = entities.find(
      (e) =>
        cleaned.includes(stripDiacritics(e.shortName)) ||
        cleaned.includes(stripDiacritics(e.code)) ||
        cleaned.includes(stripDiacritics(e.name)),
    );
    if (partial) return partial.id;

    const compact = cleaned.replace(/[^a-z0-9]+/g, ' ').trim();
    if ((compact.includes('luat') || compact.includes('law')) && compact.includes('kna')) {
      const lawEntity = entities.find((e) => {
        const hay = stripDiacritics(`${e.id} ${e.code} ${e.shortName} ${e.name}`);
        return hay.includes('luat') || hay.includes('law');
      });
      if (lawEntity) return lawEntity.id;
    }
    if ((compact.includes('tu van') || compact.includes('consulting')) && compact.includes('kna')) {
      const consultingEntity = entities.find((e) => {
        const hay = stripDiacritics(`${e.id} ${e.code} ${e.shortName} ${e.name}`);
        return hay.includes('tu van') || hay.includes('consulting') || hay.includes('kna-tv');
      });
      if (consultingEntity) return consultingEntity.id;
    }
  }
  return entities[0]?.id || 'KNA-LAW';
}

function parseBoolFlexible(raw: string, defaultVal: boolean): boolean {
  const s = stripDiacritics(raw);
  if (!s) return defaultVal;
  if (
    s === 'true' ||
    s === '1' ||
    s === 'co' ||
    s === 'yes' ||
    s === 'x' ||
    s.includes('da duyet') ||
    s.includes('da khop') ||
    s.includes('da bu') ||
    s.includes('da xac nhan') ||
    s.includes('da doi chieu')
  ) {
    return true;
  }
  if (
    s === 'false' ||
    s === '0' ||
    s === 'khong' ||
    s === 'no' ||
    s.includes('chua duyet') ||
    s.includes('chua bu') ||
    s.includes('chua khop') ||
    s.includes('chua doi chieu')
  ) {
    return false;
  }
  return defaultVal;
}

function parseDateOrDefault(raw: string, fallback = ''): string {
  const cell = parseStrictDateCell(raw);
  return cell.kind === 'valid' && cell.value ? cell.value : fallback;
}

function parseMoney(raw: unknown): number {
  const parsed = parseFinancialNumber(String(raw ?? ''));
  return parsed !== null && Number.isFinite(parsed) ? parsed : 0;
}

function parseMonthKey(raw: string, dateFallback = ''): string {
  const s = String(raw ?? '').trim();
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}`;
  const vnMatch = s.match(/^(?:t|thang\s*)?(\d{1,2})[-/](\d{4})$/i);
  if (vnMatch) return `${vnMatch[2]}-${vnMatch[1].padStart(2, '0')}`;
  if (dateFallback && dateFallback.length >= 7) return dateFallback.slice(0, 7);
  return '2026-12';
}

function findHeaderRowIndex(rows: string[][], keywordGroups: string[][]): number {
  const limit = Math.min(rows.length, 15);
  for (let i = 0; i < limit; i += 1) {
    const row = rows[i] || [];
    const normCells = row.map((c) => stripDiacritics(String(c ?? '')));
    const matchedGroups = keywordGroups.filter((group) =>
      group.some((kw) => normCells.some((cell) => cell.includes(stripDiacritics(kw)))),
    );
    if (matchedGroups.length >= Math.min(2, keywordGroups.length)) return i;
  }
  return -1;
}

// ---------------------------------------------------------------------------
// Individual flexible sheet parsers for the 8 new data tabs (+ optional tabs)
// ---------------------------------------------------------------------------

export function parseFundHandoversRows(
  rows: string[][],
  entities: LegalEntity[],
  tabName = 'Bàn giao GD quỹ',
): FundHandoverRecord[] {
  const headerIdx = findHeaderRowIndex(rows, [
    ['khoa nguon', 'ma giao dich', 'so chung tu', 'ma chung tu', 'ngay'],
    ['so tien', 'thu', 'chi', 'loai giao dich', 'noi dung', 'dien giai'],
  ]);
  if (headerIdx === -1) return [];
  const headers = rows[headerIdx].map(String);

  const keyCol = findCol(headers, ['khóa nguồn', 'khoa nguon', 'mã giao dịch', 'source key', 'id']);
  const entityCol = findCol(headers, ['pháp nhân', 'đơn vị', 'entity']);
  const dateCol = findCol(headers, ['ngày giao dịch', 'ngày chứng từ', 'ngày', 'date']);
  const typeCol = findCol(headers, ['loại giao dịch', 'loại quỹ', 'nghiệp vụ', 'loại', 'type']);
  const catCol = findCol(headers, ['nhóm chi phí', 'hạng mục', 'nhóm', 'category']);
  const voucherCol = findCol(headers, ['số chứng từ', 'mã chứng từ', 'chứng từ', 'voucher']);
  const descCol = findCol(headers, ['diễn giải', 'nội dung', 'mô tả', 'description']);
  const amtCol = findCol(headers, ['số tiền', 'giá trị', 'amount'], ['kế toán', 'gross']);
  const grossInCol = findCol(headers, ['tiền vào quỹ', 'thu quỹ', 'gross thu', 'tiền vào', 'thu'], ['kế toán']);
  const grossOutCol = findCol(headers, ['tiền ra quỹ', 'chi quỹ', 'gross chi', 'tiền ra', 'chi'], ['kế toán', 'nhóm', 'loại']);
  const accInCol = findCol(headers, ['thu kế toán', 'tiền vào kế toán', 'kế toán thu', 'acc gross in']);
  const accOutCol = findCol(headers, ['chi kế toán', 'tiền ra kế toán', 'kế toán chi', 'acc gross out']);
  const reimbCol = findCol(headers, ['đã bù ứng', 'trạng thái bù ứng', 'hoàn ứng', 'reimbursed']);
  const statusCol = findCol(headers, ['trạng thái xác minh', 'trạng thái đối chiếu', 'xác minh', 'trạng thái']);

  const out: FundHandoverRecord[] = [];
  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const r = rows[i];
    if (isBlankOrTotalRow(r)) continue;
    const rawType = stripDiacritics(typeCol >= 0 ? r[typeCol] : '');
    let fundMovementType: FundHandoverRecord['fundMovementType'] = 'chi_quy';
    if (rawType.includes('cap quy')) fundMovementType = 'cap_quy';
    else if (rawType.includes('bo sung')) fundMovementType = 'bo_sung';
    else if (rawType.includes('ung ho') || rawType.includes('tam ung')) fundMovementType = 'ung_ho';
    else if (rawType.includes('bu ung')) fundMovementType = 'bu_ung';
    else if (rawType.includes('hoan chi')) fundMovementType = 'hoan_chi';
    else if (rawType.includes('hoan quy')) fundMovementType = 'hoan_quy';

    const grossInflow = grossInCol >= 0 ? Math.abs(parseMoney(r[grossInCol])) : 0;
    const grossOutflow = grossOutCol >= 0 ? Math.abs(parseMoney(r[grossOutCol])) : 0;
    const parsedAmt = amtCol >= 0 ? Math.abs(parseMoney(r[amtCol])) : 0;
    const amount = parsedAmt || Math.max(grossInflow, grossOutflow);
    if (amount <= 0) continue;

    const finalGrossIn =
      grossInflow ||
      (fundMovementType === 'cap_quy' || fundMovementType === 'bo_sung' || fundMovementType === 'hoan_chi'
        ? amount
        : 0);
    const finalGrossOut =
      grossOutflow ||
      (fundMovementType === 'chi_quy' ||
      fundMovementType === 'ung_ho' ||
      fundMovementType === 'bu_ung' ||
      fundMovementType === 'hoan_quy'
        ? amount
        : 0);

    const hasAccCols = accInCol >= 0 || accOutCol >= 0;
    const accIn = accInCol >= 0 && String(r[accInCol] ?? '').trim() !== ''
      ? Math.abs(parseMoney(r[accInCol]))
      : undefined;
    const accOut = accOutCol >= 0 && String(r[accOutCol] ?? '').trim() !== ''
      ? Math.abs(parseMoney(r[accOutCol]))
      : undefined;

    const rawStatus = stripDiacritics(statusCol >= 0 ? r[statusCol] : '');
    const verificationStatus: FundHandoverRecord['verificationStatus'] =
      rawStatus.includes('lech') || rawStatus.includes('sai') || rawStatus.includes('mismatch')
        ? 'mismatch'
        : rawStatus.includes('can xac minh') || rawStatus.includes('cho') || rawStatus.includes('pending')
          ? 'needs_verification'
          : 'verified';

    out.push({
      id: `fh-sh-${i + 1}`,
      sourceKey: (keyCol >= 0 ? String(r[keyCol] ?? '').trim() : '') || `QCC-R${i + 1}`,
      entityId: resolveEntityIdLenient(entityCol >= 0 ? r[entityCol] : '', entities),
      date: parseDateOrDefault(dateCol >= 0 ? r[dateCol] : '', '2026-12-01'),
      fundMovementType,
      category: (catCol >= 0 ? String(r[catCol] ?? '').trim() : '') || 'Vận hành quỹ chung',
      voucherCode: (voucherCol >= 0 ? String(r[voucherCol] ?? '').trim() : '') || `CT-QCC-${i + 1}`,
      description: (descCol >= 0 ? String(r[descCol] ?? '').trim() : '') || 'Giao dịch quỹ chi chung',
      amount,
      grossInflow: finalGrossIn,
      grossOutflow: finalGrossOut,
      ...(hasAccCols && (accIn !== undefined || accOut !== undefined)
        ? { accountingGrossInflow: accIn ?? 0, accountingGrossOutflow: accOut ?? 0 }
        : {}),
      reimbursed:
        fundMovementType === 'ung_ho'
          ? parseBoolFlexible(reimbCol >= 0 ? r[reimbCol] : '', false)
          : true,
      verificationStatus,
      sourceTabName: tabName,
    });
  }
  return out;
}

export function parseFundPlansRows(
  rows: string[][],
  entities: LegalEntity[],
  tabName = 'Kế hoạch quỹ',
): FundPlanRecord[] {
  const headerIdx = findHeaderRowIndex(rows, [
    ['nhom chi phi', 'hang muc', 'khoan muc', 'danh muc', 'category'],
    ['ngan sach', 'duoc duyet', 'du kien', 'thuc chi', 'cam ket'],
  ]);
  if (headerIdx === -1) return [];
  const headers = rows[headerIdx].map(String);

  const entityCol = findCol(headers, ['pháp nhân', 'đơn vị', 'entity']);
  const monthCol = findCol(headers, ['tháng', 'kỳ', 'month']);
  const catCol = findCol(headers, ['nhóm chi phí', 'hạng mục', 'khoản mục', 'danh mục', 'category']);
  const budgetCol = findCol(headers, ['ngân sách được duyệt', 'ngân sách duyệt', 'ngân sách', 'định mức', 'budget']);
  const spentCol = findCol(headers, ['đã chi', 'thực chi', 'actual spent']);
  const commitCol = findCol(headers, ['chi dự kiến', 'kế hoạch cam kết', 'đã cam kết', 'dự kiến chi', 'committed']);
  const dateCol = findCol(headers, ['ngày dự kiến', 'ngày chi dự kiến', 'tuần dự kiến', 'expected date']);
  const noteCol = findCol(headers, ['ghi chú', 'diễn giải', 'note']);

  const out: FundPlanRecord[] = [];
  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const r = rows[i];
    if (isBlankOrTotalRow(r)) continue;
    const approvedBudget = budgetCol >= 0 ? Math.max(0, parseMoney(r[budgetCol])) : 0;
    const actualSpent = spentCol >= 0 ? Math.max(0, parseMoney(r[spentCol])) : 0;
    const committedPlanned = commitCol >= 0 ? Math.max(0, parseMoney(r[commitCol])) : 0;
    if (approvedBudget === 0 && actualSpent === 0 && committedPlanned === 0) continue;

    const expectedSpendDate = dateCol >= 0 ? parseDateOrDefault(r[dateCol], '') : '';
    const status: FundPlanRecord['status'] =
      approvedBudget > 0 && actualSpent + committedPlanned > approvedBudget
        ? 'exceeded'
        : actualSpent > 0
          ? 'approved'
          : 'planned';

    out.push({
      id: `fp-sh-${i + 1}`,
      entityId: resolveEntityIdLenient(entityCol >= 0 ? r[entityCol] : '', entities),
      monthKey: parseMonthKey(monthCol >= 0 ? r[monthCol] : '', expectedSpendDate),
      category: (catCol >= 0 ? String(r[catCol] ?? '').trim() : '') || `Hạng mục quỹ #${i + 1}`,
      approvedBudget,
      actualSpent,
      committedPlanned,
      ...(expectedSpendDate ? { expectedSpendDate } : {}),
      status,
      ...(noteCol >= 0 && String(r[noteCol] ?? '').trim()
        ? { note: String(r[noteCol]).trim().slice(0, 240) }
        : {}),
      sourceTabName: tabName,
    });
  }
  return out;
}

export function parseExpenseAllocationsRows(
  rows: string[][],
  entities: LegalEntity[],
  tabName = 'Phân bổ chi',
): ExpenseAllocationRecord[] {
  const headerIdx = findHeaderRowIndex(rows, [
    ['ma sao ke', 'so chung tu', 'ma giao dich', 'statement'],
    ['ma khoan chi', 'nghia vu', 'so tien phan bo', 'phan bo'],
  ]);
  if (headerIdx === -1) return [];
  const headers = rows[headerIdx].map(String);

  const entityCol = findCol(headers, ['pháp nhân', 'đơn vị', 'entity']);
  const stmtCol = findCol(headers, ['mã sao kê', 'số chứng từ', 'mã giao dịch', 'statement']);
  const txAmtCol = findCol(headers, ['số tiền sao kê', 'giá trị giao dịch', 'tổng sao kê', 'tx amount']);
  const expCodeCol = findCol(headers, ['mã khoản chi', 'mã nghĩa vụ', 'nghĩa vụ', 'expense code']);
  const oblAmtCol = findCol(headers, ['giá trị nghĩa vụ', 'số phải trả', 'obligation']);
  const allocAmtCol = findCol(headers, ['số tiền phân bổ', 'tiền phân bổ', 'phân bổ', 'allocated']);
  const dateCol = findCol(headers, ['ngày chi', 'ngày thanh toán', 'ngày', 'date']);
  const approvedCol = findCol(headers, ['đã duyệt', 'trạng thái duyệt', 'duyệt chi', 'approved']);
  const noteCol = findCol(headers, ['ghi chú', 'diễn giải', 'note']);

  const out: ExpenseAllocationRecord[] = [];
  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const r = rows[i];
    if (isBlankOrTotalRow(r)) continue;
    const allocatedAmount = allocAmtCol >= 0 ? Math.max(0, parseMoney(r[allocAmtCol])) : 0;
    if (allocatedAmount <= 0) continue;

    out.push({
      id: `ea-sh-${i + 1}`,
      entityId: resolveEntityIdLenient(entityCol >= 0 ? r[entityCol] : '', entities),
      statementCode: (stmtCol >= 0 ? String(r[stmtCol] ?? '').trim() : '') || `SK-CHI-${i + 1}`,
      transactionAmount: txAmtCol >= 0 ? Math.max(0, parseMoney(r[txAmtCol])) : allocatedAmount,
      expenseCode: (expCodeCol >= 0 ? String(r[expCodeCol] ?? '').trim() : '') || `CP-${i + 1}`,
      obligationAmount: oblAmtCol >= 0 ? Math.max(0, parseMoney(r[oblAmtCol])) : allocatedAmount,
      allocatedAmount,
      paymentDate: parseDateOrDefault(dateCol >= 0 ? r[dateCol] : '', '2026-12-01'),
      approvedBeforePayment: parseBoolFlexible(approvedCol >= 0 ? r[approvedCol] : '', true),
      ...(noteCol >= 0 && String(r[noteCol] ?? '').trim()
        ? { note: String(r[noteCol]).trim().slice(0, 240) }
        : {}),
      sourceTabName: tabName,
    });
  }
  return out;
}

export function parseFundReconciliationsRows(
  rows: string[][],
  entities: LegalEntity[],
  tabName = 'Đối chiếu quỹ',
): FundReconciliationRecord[] {
  const headerIdx = findHeaderRowIndex(rows, [
    ['loai', 'nghiep vu', 'chung tu', 'ky', 'thang'],
    ['ke toan', 'quy', 'thu', 'chi', 'so tien'],
  ]);
  if (headerIdx === -1) return [];
  const headers = rows[headerIdx].map(String);

  const entityCol = findCol(headers, ['pháp nhân', 'đơn vị', 'entity']);
  const periodCol = findCol(headers, ['kỳ', 'tháng', 'period']);
  const typeCol = findCol(headers, ['loại giao dịch', 'loại', 'nghiệp vụ', 'type']);
  const voucherCol = findCol(headers, ['số chứng từ', 'mã chứng từ', 'chứng từ', 'voucher']);
  const dateCol = findCol(headers, ['ngày', 'date']);
  const accInCol = findCol(headers, ['kế toán thu', 'thu kế toán', 'tiền vào kế toán', 'kt tổng vào', 'kt thu', 'tổng vào kế toán', 'acc in']);
  const accOutCol = findCol(headers, ['kế toán chi', 'chi kế toán', 'tiền ra kế toán', 'kt tổng ra', 'kt chi', 'tổng ra kế toán', 'acc out', 'số tiền kế toán']);
  const fundInCol = findCol(headers, ['quỹ thu', 'thu quỹ', 'tiền vào quỹ', 'quỹ tổng vào', 'tổng vào quỹ', 'fund in', 'số tiền quỹ']);
  const fundOutCol = findCol(headers, ['quỹ chi', 'chi quỹ', 'tiền ra quỹ', 'quỹ tổng ra', 'tổng ra quỹ', 'fund out']);
  const noteCol = findCol(headers, ['ghi chú', 'diễn giải', 'note']);

  const out: FundReconciliationRecord[] = [];
  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const r = rows[i];
    if (isBlankOrTotalRow(r)) continue;
    const accountingGrossIn = accInCol >= 0 ? Math.abs(parseMoney(r[accInCol])) : 0;
    const accountingGrossOut = accOutCol >= 0 ? Math.abs(parseMoney(r[accOutCol])) : 0;
    const fundGrossIn = fundInCol >= 0 ? Math.abs(parseMoney(r[fundInCol])) : 0;
    const fundGrossOut = fundOutCol >= 0 ? Math.abs(parseMoney(r[fundOutCol])) : 0;
    if (accountingGrossIn + accountingGrossOut + fundGrossIn + fundGrossOut <= 0) continue;

    const rawType = stripDiacritics(typeCol >= 0 ? r[typeCol] : '');
    let transferType: FundReconciliationRecord['transferType'] = 'cap_quy';
    if (rawType.includes('bo sung')) transferType = 'bo_sung';
    else if (rawType.includes('hoan quy')) transferType = 'hoan_quy';
    else if (rawType.includes('bu ung') || rawType.includes('ung ho')) transferType = 'bu_ung_ho';

    const date = parseDateOrDefault(dateCol >= 0 ? r[dateCol] : '', '2026-12-01');
    out.push({
      id: `fr-sh-${i + 1}`,
      entityId: resolveEntityIdLenient(entityCol >= 0 ? r[entityCol] : '', entities),
      periodKey: parseMonthKey(periodCol >= 0 ? r[periodCol] : '', date),
      transferType,
      voucherCode: (voucherCol >= 0 ? String(r[voucherCol] ?? '').trim() : '') || `DCQ-${i + 1}`,
      date,
      accountingGrossIn,
      accountingGrossOut,
      fundGrossIn,
      fundGrossOut,
      ...(noteCol >= 0 && String(r[noteCol] ?? '').trim()
        ? { note: String(r[noteCol]).trim().slice(0, 240) }
        : {}),
      sourceTabName: tabName,
    });
  }
  return out;
}

export function parseExpenseBudgetsRows(
  rows: string[][],
  entities: LegalEntity[],
  tabName = 'Ngân sách chi',
): ExpenseBudgetRecord[] {
  const headerIdx = findHeaderRowIndex(rows, [
    ['loai chi', 'nhom chi phi', 'hang muc', 'danh muc', 'category'],
    ['ngan sach', 'du toan', 'han muc', 'budget'],
  ]);
  if (headerIdx === -1) return [];
  const headers = rows[headerIdx].map(String);

  const entityCol = findCol(headers, ['pháp nhân', 'đơn vị', 'entity']);
  const monthCol = findCol(headers, ['tháng', 'kỳ', 'month']);
  const catCol = findCol(headers, ['loại chi', 'nhóm chi phí', 'hạng mục', 'danh mục', 'category']);
  const deptCol = findCol(headers, ['bộ phận', 'phòng ban', 'department']);
  const budgetCol = findCol(headers, ['ngân sách', 'dự toán', 'hạn mức', 'budget']);
  const actualCol = findCol(headers, ['thực chi', 'đã chi', 'actual']);
  const projCol = findCol(headers, ['tổng chi dự kiến', 'dự kiến chi', 'cam kết', 'projected']);
  const noteCol = findCol(headers, ['ghi chú', 'diễn giải', 'note']);

  const out: ExpenseBudgetRecord[] = [];
  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const r = rows[i];
    if (isBlankOrTotalRow(r)) continue;
    const budgetAmount = budgetCol >= 0 ? Math.max(0, parseMoney(r[budgetCol])) : 0;
    if (budgetAmount <= 0) continue;

    const hasActual = actualCol >= 0 && String(r[actualCol] ?? '').trim() !== '';
    const hasProj = projCol >= 0 && String(r[projCol] ?? '').trim() !== '';

    out.push({
      id: `eb-sh-${i + 1}`,
      entityId: resolveEntityIdLenient(entityCol >= 0 ? r[entityCol] : '', entities),
      monthKey: parseMonthKey(monthCol >= 0 ? r[monthCol] : ''),
      category: (catCol >= 0 ? String(r[catCol] ?? '').trim() : '') || `Loại chi #${i + 1}`,
      department: (deptCol >= 0 ? String(r[deptCol] ?? '').trim() : '') || 'Vận hành chung',
      budgetAmount,
      ...(hasActual ? { actualSpentOverride: Math.max(0, parseMoney(r[actualCol])) } : {}),
      ...(hasProj ? { projectedTotalOverride: Math.max(0, parseMoney(r[projCol])) } : {}),
      ...(noteCol >= 0 && String(r[noteCol] ?? '').trim()
        ? { note: String(r[noteCol]).trim().slice(0, 240) }
        : {}),
      sourceTabName: tabName,
    });
  }
  return out;
}

export function parseReceiptAdjustmentsRows(
  rows: string[][],
  entities: LegalEntity[],
  tabName = 'Điều chỉnh thu',
): ReceiptAdjustmentRecord[] {
  const headerIdx = findHeaderRowIndex(rows, [
    ['ma hop dong', 'khoan thu goc', 'ma thu goc', 'hop dong'],
    ['so tien', 'gia tri', 'loai dieu chinh', 'hoan tien', 'ly do'],
  ]);
  if (headerIdx === -1) return [];
  const headers = rows[headerIdx].map(String);

  const entityCol = findCol(headers, ['pháp nhân', 'đơn vị', 'entity']);
  const origCol = findCol(headers, ['khoản thu gốc', 'mã thu gốc', 'chứng từ gốc', 'original receipt']);
  const contractCol = findCol(headers, ['mã hợp đồng', 'hợp đồng', 'contract']);
  const instCol = findCol(headers, ['đợt thu', 'mã đợt', 'installment']);
  const typeCol = findCol(headers, ['loại điều chỉnh', 'loại', 'hình thức', 'type']);
  const amtCol = findCol(headers, ['số tiền', 'giá trị', 'amount']);
  const dateCol = findCol(headers, ['ngày điều chỉnh', 'ngày hoàn tiền', 'ngày', 'date']);
  const reasonCol = findCol(headers, ['lý do', 'diễn giải', 'ghi chú', 'reason']);
  const reconCol = findCol(headers, ['đối chiếu kế toán', 'đã đối chiếu', 'reconciled']);

  const out: ReceiptAdjustmentRecord[] = [];
  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const r = rows[i];
    if (isBlankOrTotalRow(r)) continue;
    const amount = amtCol >= 0 ? Math.abs(parseMoney(r[amtCol])) : 0;
    if (amount <= 0) continue;

    const rawType = stripDiacritics(typeCol >= 0 ? r[typeCol] : '');
    let adjustmentType: ReceiptAdjustmentRecord['adjustmentType'] = 'refund';
    if (rawType.includes('rui ro') || rawType.includes('risk')) adjustmentType = 'risky_receipt';
    else if (rawType.includes('phi') || rawType.includes('giam tru') || rawType.includes('fee')) {
      adjustmentType = 'fee_deduction';
    } else if (rawType.includes('phan loai') || rawType.includes('chuyen')) {
      adjustmentType = 'reclassification';
    }

    out.push({
      id: `ra-sh-${i + 1}`,
      entityId: resolveEntityIdLenient(entityCol >= 0 ? r[entityCol] : '', entities),
      originalReceiptCode:
        (origCol >= 0 ? String(r[origCol] ?? '').trim() : '') || `TTN-ORIG-${i + 1}`,
      contractCode: (contractCol >= 0 ? String(r[contractCol] ?? '').trim() : '') || `HD-${i + 1}`,
      ...(instCol >= 0 && String(r[instCol] ?? '').trim()
        ? { installmentCode: String(r[instCol]).trim() }
        : {}),
      adjustmentType,
      amount,
      date: parseDateOrDefault(dateCol >= 0 ? r[dateCol] : '', '2026-12-01'),
      reason: (reasonCol >= 0 ? String(r[reasonCol] ?? '').trim() : '') || 'Điều chỉnh khoản thu',
      reconciledWithAccounting: parseBoolFlexible(reconCol >= 0 ? r[reconCol] : '', true),
      sourceTabName: tabName,
    });
  }
  return out;
}

export function parseHandoverReconciliationsRows(
  rows: string[][],
  entities: LegalEntity[],
  tabName = 'Đối chiếu bàn giao',
): HandoverReconciliationRecord[] {
  const headerIdx = findHeaderRowIndex(rows, [
    ['ky', 'thang', 'phap nhan', 'period'],
    ['ke toan', 'hop dong', 'so luong', 'tong tien', 'ban giao'],
  ]);
  if (headerIdx === -1) return [];
  const headers = rows[headerIdx].map(String);

  const entityCol = findCol(headers, ['pháp nhân', 'đơn vị', 'entity']);
  const periodCol = findCol(headers, ['kỳ', 'tháng', 'period']);
  const accCountCol = findCol(headers, ['sl kế toán', 'sl gd kế toán', 'sl gd kt', 'số gd kế toán', 'số lượng kế toán', 'acc count']);
  const hdCountCol = findCol(headers, ['sl hợp đồng', 'sl gd hợp đồng', 'sl gd hđ', 'số gd hợp đồng', 'số lượng hợp đồng', 'contract count']);
  const accAmtCol = findCol(headers, ['tổng tiền kế toán', 'tổng tiền kt', 'tiền kế toán bàn giao', 'acc amount']);
  const hdAmtCol = findCol(headers, ['tổng tiền hợp đồng', 'tổng tiền hđ', 'tiền hợp đồng nhận', 'contract amount']);
  const noteCol = findCol(headers, ['ghi chú', 'diễn giải', 'note']);

  const out: HandoverReconciliationRecord[] = [];
  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const r = rows[i];
    if (isBlankOrTotalRow(r)) continue;
    const accountingTxCount = accCountCol >= 0 ? Math.max(0, Math.round(parseMoney(r[accCountCol]))) : 0;
    const contractTxCount = hdCountCol >= 0 ? Math.max(0, Math.round(parseMoney(r[hdCountCol]))) : 0;
    const accountingTotalAmount = accAmtCol >= 0 ? Math.max(0, parseMoney(r[accAmtCol])) : 0;
    const contractTotalAmount = hdAmtCol >= 0 ? Math.max(0, parseMoney(r[hdAmtCol])) : 0;
    if (accountingTxCount + contractTxCount + accountingTotalAmount + contractTotalAmount <= 0) continue;

    out.push({
      id: `hr-sh-${i + 1}`,
      entityId: resolveEntityIdLenient(entityCol >= 0 ? r[entityCol] : '', entities),
      periodKey: parseMonthKey(periodCol >= 0 ? r[periodCol] : ''),
      accountingTxCount,
      contractTxCount,
      accountingTotalAmount,
      contractTotalAmount,
      ...(noteCol >= 0 && String(r[noteCol] ?? '').trim()
        ? { note: String(r[noteCol]).trim().slice(0, 240) }
        : {}),
      sourceTabName: tabName,
    });
  }
  return out;
}

export function parseForecastHistoryRows(
  rows: string[][],
  entities: LegalEntity[],
  tabName = 'Lịch sử dự báo',
): ForecastHistoryRecord[] {
  const headerIdx = findHeaderRowIndex(rows, [
    ['ky du bao', 'tuan', 'ngay chot', 'period'],
    ['du bao thu', 'thu du bao', 'thuc thu', 'thu thuc te', 'forecast', 'actual'],
  ]);
  if (headerIdx === -1) return [];
  const headers = rows[headerIdx].map(String);

  const entityCol = findCol(headers, ['pháp nhân', 'đơn vị', 'entity']);
  const snapDateCol = findCol(headers, ['ngày chốt', 'ngày lưu', 'snapshot date']);
  const periodCol = findCol(headers, ['kỳ dự báo', 'tuần', 'kỳ', 'period']);
  const startCol = findCol(headers, ['từ ngày', 'ngày bắt đầu', 'start date']);
  const endCol = findCol(headers, ['đến ngày', 'ngày kết thúc', 'end date']);
  const fcInCol = findCol(headers, ['dự báo thu', 'thu dự báo', 'forecast inflow']);
  const actInCol = findCol(headers, ['thực thu', 'thu thực tế', 'actual inflow']);
  const fcOutCol = findCol(headers, ['dự báo chi', 'chi dự báo', 'forecast outflow']);
  const actOutCol = findCol(headers, ['thực chi', 'chi thực tế', 'actual outflow']);
  const onTimeCol = findCol(headers, ['thu đúng hạn', 'đúng/trước hạn', 'on time']);
  const scenCol = findCol(headers, ['kịch bản', 'scenario']);

  const out: ForecastHistoryRecord[] = [];
  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const r = rows[i];
    if (isBlankOrTotalRow(r)) continue;
    const lockedForecastInflow = fcInCol >= 0 ? Math.max(0, parseMoney(r[fcInCol])) : 0;
    const actualInflow = actInCol >= 0 ? Math.max(0, parseMoney(r[actInCol])) : 0;
    const lockedForecastOutflow = fcOutCol >= 0 ? Math.max(0, parseMoney(r[fcOutCol])) : 0;
    const actualOutflow = actOutCol >= 0 ? Math.max(0, parseMoney(r[actOutCol])) : 0;
    if (lockedForecastInflow + actualInflow + lockedForecastOutflow + actualOutflow <= 0) continue;

    const rawScen = stripDiacritics(scenCol >= 0 ? r[scenCol] : '');
    const scenarioUsed: ForecastHistoryRecord['scenarioUsed'] =
      rawScen.includes('than trong') || rawScen.includes('conservative')
        ? 'conservative'
        : rawScen.includes('thuan loi') || rawScen.includes('optimistic')
          ? 'optimistic'
          : 'base';

    const onTimeRaw = onTimeCol >= 0 ? Math.max(0, parseMoney(r[onTimeCol])) : 0;
    out.push({
      id: `fvh-sh-${i + 1}`,
      entityId: resolveEntityIdLenient(entityCol >= 0 ? r[entityCol] : '', entities),
      snapshotDate: parseDateOrDefault(snapDateCol >= 0 ? r[snapDateCol] : '', '2026-12-01'),
      periodLabel: (periodCol >= 0 ? String(r[periodCol] ?? '').trim() : '') || `Kỳ #${i + 1}`,
      weekStartDate: parseDateOrDefault(startCol >= 0 ? r[startCol] : '', ''),
      weekEndDate: parseDateOrDefault(endCol >= 0 ? r[endCol] : '', ''),
      lockedForecastInflow,
      actualInflow,
      lockedForecastOutflow,
      actualOutflow,
      onTimeOrEarlyReceiptAmount: onTimeRaw > 0 ? Math.min(onTimeRaw, actualInflow) : actualInflow,
      totalActualReceiptAmount: actualInflow,
      scenarioUsed,
      sourceTabName: tabName,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Match tabs across one or more spreadsheets (1-file or 3-file setup)
// ---------------------------------------------------------------------------

export interface RawExtensionSheetSource {
  spreadsheetId: string;
  sourceHint?: CfoSourceFileKey;
  tabs: Record<string, string[][]>;
}

function matchTabKeyForSheet(
  tabName: string,
  sourceHint?: CfoSourceFileKey,
): CfoExtensionTabKey | null {
  const a = stripDiacritics(tabName);
  if (a.includes('dashboard cfo') || a === 'cfo dashboard') {
    if (sourceHint === 'shared_fund') return 'fund_dashboard';
    if (sourceHint === 'accounting') return 'accounting_dashboard';
    if (sourceHint === 'contracts') return 'contracts_dashboard';
    if (a.includes('quy')) return 'fund_dashboard';
    if (a.includes('ke toan')) return 'accounting_dashboard';
    return 'contracts_dashboard';
  }
  for (const entry of CFO_EXTENSION_TAB_CATALOG) {
    if (entry.tabKey.endsWith('_dashboard')) continue;
    if (entry.aliases.some((alias) => a === stripDiacritics(alias) || a.includes(stripDiacritics(alias)))) {
      return entry.tabKey;
    }
  }
  return null;
}

/**
 * Pure parser: chuyển đổi tập tab thô từ 1 hoặc 3 file Google Sheets sang `CfoSheetExtensionBundle`.
 */
export function parseCfoExtensionTabsFromRawSheets(
  sources: RawExtensionSheetSource[],
  entities: LegalEntity[],
  syncedAtISO = new Date().toISOString(),
): CfoSheetExtensionBundle {
  const bundle = createEmptyCfoExtensionBundle('live_not_configured');
  const detectionMap = new Map<CfoExtensionTabKey, CfoTabDetectionEntry>();
  for (const entry of bundle.syncMeta.detectedTabs) {
    detectionMap.set(entry.tabKey, { ...entry });
  }

  const spreadsheetIds = new Set<string>();
  const restrictedCashItems: RestrictedCashRecord[] = [];
  const contractPipelineSupplements: ContractPipelineSupplement[] = [];

  for (const src of sources) {
    spreadsheetIds.add(src.spreadsheetId);
    for (const [tabName, rows] of Object.entries(src.tabs)) {
      const matchedKey = matchTabKeyForSheet(tabName, src.sourceHint);
      if (matchedKey) {
        let rowCount = 0;
        if (matchedKey === 'fund_handovers') {
          const parsed = parseFundHandoversRows(rows, entities, tabName);
          bundle.fundHandovers.push(...parsed);
          rowCount = parsed.length;
        } else if (matchedKey === 'fund_plans') {
          const parsed = parseFundPlansRows(rows, entities, tabName);
          bundle.fundPlans.push(...parsed);
          rowCount = parsed.length;
        } else if (matchedKey === 'expense_allocations') {
          const parsed = parseExpenseAllocationsRows(rows, entities, tabName);
          bundle.expenseAllocations.push(...parsed);
          rowCount = parsed.length;
        } else if (matchedKey === 'fund_reconciliations') {
          const parsed = parseFundReconciliationsRows(rows, entities, tabName);
          bundle.fundReconciliations.push(...parsed);
          rowCount = parsed.length;
        } else if (matchedKey === 'expense_budgets') {
          const parsed = parseExpenseBudgetsRows(rows, entities, tabName);
          bundle.expenseBudgets.push(...parsed);
          rowCount = parsed.length;
        } else if (matchedKey === 'receipt_adjustments') {
          const parsed = parseReceiptAdjustmentsRows(rows, entities, tabName);
          bundle.receiptAdjustments.push(...parsed);
          rowCount = parsed.length;
        } else if (matchedKey === 'handover_recons') {
          const parsed = parseHandoverReconciliationsRows(rows, entities, tabName);
          bundle.handoverReconciliations.push(...parsed);
          rowCount = parsed.length;
        } else if (matchedKey === 'forecast_history') {
          const parsed = parseForecastHistoryRows(rows, entities, tabName);
          bundle.forecastHistory.push(...parsed);
          rowCount = parsed.length;
        } else {
          rowCount = Math.max(0, rows.length - 1);
        }

        const prev = detectionMap.get(matchedKey);
        if (prev) {
          detectionMap.set(matchedKey, {
            ...prev,
            matchedTabName: tabName,
            spreadsheetId: src.spreadsheetId,
            detected: true,
            rowCount: prev.rowCount + rowCount,
          });
        }
        continue;
      }

      // Optional supplementary tabs (tiền hạn chế sử dụng / hợp đồng chưa ký)
      const normTab = stripDiacritics(tabName);
      if (normTab.includes('han che') || normTab.includes('ky quy')) {
        const headerIdx = findHeaderRowIndex(rows, [['so tien', 'gia tri'], ['tai khoan', 'noi dung', 'muc dich']]);
        if (headerIdx >= 0) {
          const headers = rows[headerIdx].map(String);
          const entCol = findCol(headers, ['pháp nhân', 'đơn vị']);
          const accCol = findCol(headers, ['mã tài khoản', 'tài khoản']);
          const labelCol = findCol(headers, ['nội dung', 'mục đích', 'diễn giải']);
          const amtCol = findCol(headers, ['số tiền', 'giá trị']);
          const relCol = findCol(headers, ['ngày giải tỏa', 'hạn giải tỏa', 'ngày dự kiến']);
          for (let i = headerIdx + 1; i < rows.length; i += 1) {
            const r = rows[i];
            if (isBlankOrTotalRow(r)) continue;
            const amount = amtCol >= 0 ? Math.max(0, parseMoney(r[amtCol])) : 0;
            if (amount <= 0) continue;
            restrictedCashItems.push({
              id: `rc-sh-${i + 1}`,
              entityId: resolveEntityIdLenient(entCol >= 0 ? r[entCol] : '', entities),
              accountCode: (accCol >= 0 ? String(r[accCol] ?? '').trim() : '') || 'TK-KQ',
              label: (labelCol >= 0 ? String(r[labelCol] ?? '').trim() : '') || 'Tiền hạn chế sử dụng',
              amount,
              releaseDate: relCol >= 0 ? parseDateOrDefault(r[relCol], '') : '',
            });
          }
        }
      } else if (normTab.includes('chua ky') || normTab.includes('pipeline')) {
        const headerIdx = findHeaderRowIndex(rows, [['khach hang', 'ma hop dong'], ['gia tri', 'so tien']]);
        if (headerIdx >= 0) {
          const headers = rows[headerIdx].map(String);
          const entCol = findCol(headers, ['pháp nhân', 'đơn vị']);
          const codeCol = findCol(headers, ['mã hợp đồng', 'mã']);
          const custCol = findCol(headers, ['khách hàng', 'đối tác']);
          const grpCol = findCol(headers, ['nhóm dịch vụ', 'dịch vụ', 'bộ phận']);
          const amtCol = findCol(headers, ['giá trị', 'số tiền']);
          const stCol = findCol(headers, ['trạng thái', 'điều kiện']);
          for (let i = headerIdx + 1; i < rows.length; i += 1) {
            const r = rows[i];
            if (isBlankOrTotalRow(r)) continue;
            const estimatedValue = amtCol >= 0 ? Math.max(0, parseMoney(r[amtCol])) : 0;
            if (estimatedValue <= 0) continue;
            const rawSt = stripDiacritics(stCol >= 0 ? r[stCol] : '');
            contractPipelineSupplements.push({
              id: `cps-sh-${i + 1}`,
              entityId: resolveEntityIdLenient(entCol >= 0 ? r[entCol] : '', entities),
              code: (codeCol >= 0 ? String(r[codeCol] ?? '').trim() : '') || `PIPE-${i + 1}`,
              counterparty: (custCol >= 0 ? String(r[custCol] ?? '').trim() : '') || 'Khách hàng tiềm năng',
              serviceGroup: (grpCol >= 0 ? String(r[grpCol] ?? '').trim() : '') || 'Dự án mới',
              eligibilityStatus: rawSt.includes('chua du dieu kien') ? 'ineligible' : 'unsigned',
              estimatedValue,
            });
          }
        }
      } else if (normTab.includes('hop dong') || normTab.includes('contract')) {
        // Đọc cột tùy chọn trên tab lõi Hợp đồng (trạng thái ký / điều kiện dự báo / nhóm dịch vụ / hạn gốc)
        const headerIdx = findHeaderRowIndex(rows, [['ma hop dong', 'ma hd', 'khach hang'], ['gia tri', 'tong gia tri', 'so tien']]);
        if (headerIdx >= 0) {
          const headers = rows[headerIdx].map(String);
          const stCol = findCol(headers, ['trạng thái ký', 'điều kiện dự báo', 'tình trạng ký', 'eligibility']);
          const grpCol = findCol(headers, ['nhóm dịch vụ', 'loại dịch vụ', 'service group']);
          if (stCol >= 0 || grpCol >= 0) {
            const entCol = findCol(headers, ['pháp nhân', 'đơn vị']);
            const codeCol = findCol(headers, ['mã hợp đồng', 'mã hđ', 'số hợp đồng']);
            const custCol = findCol(headers, ['khách hàng', 'đối tác']);
            const amtCol = findCol(headers, ['tổng giá trị', 'giá trị hợp đồng', 'giá trị']);
            const origDueCol = findCol(headers, ['hạn gốc', 'ngày đến hạn gốc', 'original due']);
            const shiftDueCol = findCol(headers, ['ngày dời lịch', 'hạn mới', 'shifted due']);
            for (let i = headerIdx + 1; i < rows.length; i += 1) {
              const r = rows[i];
              if (isBlankOrTotalRow(r)) continue;
              const rawSt = stripDiacritics(stCol >= 0 ? r[stCol] : '');
              const isUnsigned = rawSt.includes('chua ky') || rawSt.includes('unsigned') || rawSt.includes('du thao');
              const isIneligible =
                rawSt.includes('chua du dieu kien') ||
                rawSt.includes('khong du dieu kien') ||
                rawSt.includes('ineligible');
              const serviceGroup = grpCol >= 0 ? String(r[grpCol] ?? '').trim() : '';
              if (!isUnsigned && !isIneligible && !serviceGroup) continue;
              const estimatedValue = amtCol >= 0 ? Math.max(0, parseMoney(r[amtCol])) : 0;
              contractPipelineSupplements.push({
                id: `cps-core-${i + 1}`,
                entityId: resolveEntityIdLenient(entCol >= 0 ? r[entCol] : '', entities),
                code: (codeCol >= 0 ? String(r[codeCol] ?? '').trim() : '') || `HD-CORE-${i + 1}`,
                counterparty: (custCol >= 0 ? String(r[custCol] ?? '').trim() : '') || 'Khách hàng',
                serviceGroup: serviceGroup || 'Dịch vụ chung',
                eligibilityStatus: isIneligible
                  ? 'ineligible'
                  : isUnsigned
                    ? 'unsigned'
                    : 'signed_eligible',
                estimatedValue,
                ...(origDueCol >= 0 && parseDateOrDefault(r[origDueCol], '')
                  ? { originalDueDate: parseDateOrDefault(r[origDueCol], '') }
                  : {}),
                ...(shiftDueCol >= 0 && parseDateOrDefault(r[shiftDueCol], '')
                  ? { shiftedDueDate: parseDateOrDefault(r[shiftDueCol], '') }
                  : {}),
              });
            }
          }
        }
      } else if (normTab.includes('tai khoan') || normTab.includes('so du') || normTab.includes('bank')) {
        // Đọc cột tùy chọn Tiền hạn chế sử dụng / Ký quỹ ngay trên tab Tài khoản ngân hàng
        const headerIdx = findHeaderRowIndex(rows, [['tai khoan', 'ngan hang', 'ma tk'], ['han che', 'ky quy', 'so du']]);
        if (headerIdx >= 0) {
          const headers = rows[headerIdx].map(String);
          const restrictedCol = findCol(headers, ['tiền hạn chế', 'hạn chế sử dụng', 'ký quỹ', 'phong tỏa', 'restricted']);
          if (restrictedCol >= 0) {
            const entCol = findCol(headers, ['pháp nhân', 'đơn vị']);
            const accCol = findCol(headers, ['mã tài khoản', 'mã tk', 'tài khoản']);
            const bankCol = findCol(headers, ['ngân hàng', 'tên tài khoản', 'ghi chú']);
            const relCol = findCol(headers, ['ngày giải tỏa', 'hạn giải tỏa']);
            for (let i = headerIdx + 1; i < rows.length; i += 1) {
              const r = rows[i];
              if (isBlankOrTotalRow(r)) continue;
              const amount = Math.max(0, parseMoney(r[restrictedCol]));
              if (amount <= 0) continue;
              restrictedCashItems.push({
                id: `rc-core-${i + 1}`,
                entityId: resolveEntityIdLenient(entCol >= 0 ? r[entCol] : '', entities),
                accountCode: (accCol >= 0 ? String(r[accCol] ?? '').trim() : '') || `TK-${i + 1}`,
                label: (bankCol >= 0 ? String(r[bankCol] ?? '').trim() : '') || 'Tiền hạn chế sử dụng',
                amount,
                releaseDate: relCol >= 0 ? parseDateOrDefault(r[relCol], '') : '',
              });
            }
          }
        }
      }
    }
  }

  bundle.restrictedCashItems = restrictedCashItems;
  bundle.contractPipelineSupplements = contractPipelineSupplements;

  const detectedTabs = Array.from(detectionMap.values());
  const detectedCount = detectedTabs.filter((t) => t.detected).length;

  bundle.syncMeta = {
    mode:
      detectedCount >= 8
        ? 'live_detected'
        : detectedCount > 0
          ? 'live_partial'
          : 'live_not_configured',
    syncedAt: syncedAtISO,
    sourceSpreadsheetIds: Array.from(spreadsheetIds),
    detectedTabs,
  };
  bundle.updatedAt = syncedAtISO;
  return bundle;
}

/**
 * Đọc mở rộng 11 sheet mới từ danh sách URL Google Sheet đã cấu hình (1 file tổng hoặc 3 file riêng).
 * Không làm lỗi luồng đồng bộ 5 tab lõi nếu file chưa có các tab mới.
 */
export async function fetchCfoExtensionsFromGoogleSheets(params: {
  sourceUrls: Array<{ url?: string; sourceHint?: CfoSourceFileKey }>;
  accessToken: string;
  entities: LegalEntity[];
}): Promise<{ bundle: CfoSheetExtensionBundle; warnings: string[] }> {
  const warnings: string[] = [];
  const uniqueById = new Map<string, { spreadsheetId: string; sourceHint?: CfoSourceFileKey }>();

  for (const item of params.sourceUrls) {
    if (!item.url?.trim()) continue;
    const parsed = parseGoogleSheetUrl(item.url.trim());
    if (!parsed) continue;
    if (!uniqueById.has(parsed.spreadsheetId)) {
      uniqueById.set(parsed.spreadsheetId, {
        spreadsheetId: parsed.spreadsheetId,
        sourceHint: item.sourceHint,
      });
    }
  }

  if (uniqueById.size === 0) {
    return {
      bundle: createEmptyCfoExtensionBundle('live_not_configured'),
      warnings,
    };
  }

  const rawSources: RawExtensionSheetSource[] = [];
  for (const target of uniqueById.values()) {
    try {
      const metaRes = await fetchWithRetryBackoff(
        `https://sheets.googleapis.com/v4/spreadsheets/${target.spreadsheetId}?fields=sheets.properties(title,sheetId)`,
        {
          headers: { Authorization: `Bearer ${params.accessToken}` },
        },
      );
      if (!metaRes.ok) {
        warnings.push(
          `Không thể đọc danh sách tab mở rộng của file ${target.spreadsheetId} (HTTP ${metaRes.status}).`,
        );
        continue;
      }
      const metaJson = (await metaRes.json()) as {
        sheets?: Array<{ properties?: { title?: string } }>;
      };
      const titles = (metaJson.sheets || [])
        .map((s) => s.properties?.title || '')
        .filter(Boolean);

      const candidateTitles = titles.filter((t) => {
        if (matchTabKeyForSheet(t, target.sourceHint)) return true;
        const a = stripDiacritics(t);
        return (
          a.includes('han che') ||
          a.includes('ky quy') ||
          a.includes('chua ky') ||
          a.includes('pipeline') ||
          a.includes('hop dong') ||
          a.includes('tai khoan') ||
          a.includes('so du')
        );
      });

      if (candidateTitles.length === 0) {
        rawSources.push({
          spreadsheetId: target.spreadsheetId,
          sourceHint: target.sourceHint,
          tabs: {},
        });
        continue;
      }

      const rangeParams = candidateTitles
        .map((title) => `ranges=${encodeURIComponent(`'${title.replace(/'/g, "''")}'!A1:Z1000`)}`)
        .join('&');
      const valRes = await fetchWithRetryBackoff(
        `https://sheets.googleapis.com/v4/spreadsheets/${target.spreadsheetId}/values:batchGet?${rangeParams}&valueRenderOption=FORMATTED_VALUE`,
        {
          headers: { Authorization: `Bearer ${params.accessToken}` },
        },
      );
      if (!valRes.ok) {
        warnings.push(
          `Không thể đọc nội dung các tab mở rộng từ file ${target.spreadsheetId} (HTTP ${valRes.status}).`,
        );
        continue;
      }
      const valJson = (await valRes.json()) as {
        valueRanges?: Array<{ values?: string[][] }>;
      };
      const tabs: Record<string, string[][]> = {};
      candidateTitles.forEach((title, idx) => {
        tabs[title] = valJson.valueRanges?.[idx]?.values ?? [];
      });
      rawSources.push({
        spreadsheetId: target.spreadsheetId,
        sourceHint: target.sourceHint,
        tabs,
      });
    } catch (err) {
      warnings.push(
        `Lỗi đọc tab mở rộng file ${target.spreadsheetId}: ${err instanceof Error ? err.message : 'không xác định'}`,
      );
    }
  }

  return {
    bundle: parseCfoExtensionTabsFromRawSheets(rawSources, params.entities),
    warnings,
  };
}
