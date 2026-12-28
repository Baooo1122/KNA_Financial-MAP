import {
  COMMON_FUND_CANONICAL_HEADERS,
  COMMON_FUND_COLUMNS,
  COMMON_FUND_DATA_END_ROW,
  COMMON_FUND_DATA_START_ROW,
  COMMON_FUND_HEADER_ROW_NUMBER,
  COMMON_FUND_MAX_CAPACITY_ROWS,
  COMMON_FUND_TOTAL_COLUMNS,
  computeExpectedCommonFundDeltas,
  DEFAULT_COMMON_FUND_VALIDATION_LISTS,
  expectedFixedIdForRowNumber,
  type CommonFundTxType,
} from './commonFundSchema.ts';
import {
  CLOSING_PRICE_TAB_HEADERS,
  INVESTMENT_ACCOUNT_TAB_HEADERS,
  INVESTMENT_TAB_DEFAULT_TITLES,
  STOCK_TX_TAB_HEADERS,
  TERM_DEPOSIT_TAB_HEADERS,
} from './investmentSheetsSchema.ts';

export interface MockSheetsServerOptions {
  /** Số dòng Quỹ chung đã có dữ liệu nghiệp vụ sẵn (bắt đầu từ hàng 8). VD: 550 -> hàng trống kế tiếp là 558 (Q-000551) */
  initialCommonFundPopulatedCount?: number;
  /** Cố tình làm hỏng header hàng 7 để kiểm thử cơ chế dừng an toàn */
  corruptHeaderMode?: 'missing_column' | 'duplicate_column' | null;
  /** Giả lập lỗi mất mạng SAU khi Google Sheets đã ghi xong 1 lần (để kiểm thử khôi phục chống trùng) */
  dropResponseAfterBatchUpdateOnce?: boolean;
  /** Giả lập cột J trả về lỗi công thức sau khi ghi (để kiểm thử chuyển trạng thái Cần đối chiếu + khóa gửi lại) */
  forceInvalidCheckFormulaOnce?: boolean;
  /** Giả lập độ trễ ngắn cho batchUpdate để test 2 người ghi đồng thời */
  batchUpdateDelayMs?: number;
}

function colLetterToIndex(col: string): number {
  let idx = 0;
  for (let i = 0; i < col.length; i += 1) {
    idx = idx * 26 + (col.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseA1Range(a1: string): {
  tabTitle: string;
  startCol: number;
  startRow: number;
  endCol: number;
  endRow: number;
} {
  const bangIdx = a1.indexOf('!');
  const rawTab = bangIdx >= 0 ? a1.slice(0, bangIdx) : 'Nhật ký quỹ';
  const tabTitle = rawTab.replace(/^'+|'+$/g, '').replace(/''/g, "'");
  const rangePart = bangIdx >= 0 ? a1.slice(bangIdx + 1) : a1;
  const parts = rangePart.split(':');
  const startMatch = parts[0].match(/^([A-Z]+)(\d+)?$/i);
  const endMatch = (parts[1] || parts[0]).match(/^([A-Z]+)(\d+)?$/i);
  const startCol = startMatch ? colLetterToIndex(startMatch[1].toUpperCase()) : 0;
  const startRow = startMatch && startMatch[2] ? Number(startMatch[2]) : 1;
  const endCol = endMatch ? colLetterToIndex(endMatch[1].toUpperCase()) : startCol;
  const endRow = endMatch && endMatch[2] ? Number(endMatch[2]) : 1000;
  return { tabTitle, startCol, startRow, endCol, endRow };
}

function buildFormulaTemplatesForRow(rowNumber: number): {
  colC: string;
  colJ: string;
  colR: string;
  colS: string;
  colT: string;
  colU: string;
} {
  return {
    colC: `=IF(COUNTA(B${rowNumber},D${rowNumber})<2,"","QC-"&TEXT(B${rowNumber},"YYYYMM")&"-"&RIGHT(K${rowNumber},3))`,
    colJ: `=IF(COUNTA(B${rowNumber},D${rowNumber},E${rowNumber},G${rowNumber})=0,"",IF(AND(B${rowNumber}<>"",D${rowNumber}<>"",G${rowNumber}>0,L${rowNumber}<>""),"Hợp lệ","Thiếu dữ liệu"))`,
    colR: `=IF(J${rowNumber}<>"Hợp lệ","",IF(Q${rowNumber}="Từ chối","Từ chối",IF(AND(Q${rowNumber}="Đã xác nhận",N${rowNumber}<>""),"Đã đủ điều kiện chứng từ","Đã ghi sổ")))`,
    colS: `=IF(J${rowNumber}<>"Hợp lệ",0,IF(OR(D${rowNumber}="Cấp quỹ",D${rowNumber}="Bổ sung quỹ"),G${rowNumber},IF(AND(D${rowNumber}="Chi",L${rowNumber}="Tiền quỹ"),-G${rowNumber},IF(D${rowNumber}="Bù ứng hộ",-G${rowNumber},IF(AND(D${rowNumber}="Hoàn chi",L${rowNumber}="Tiền quỹ"),G${rowNumber},0)))))`,
    colT: `=IF(J${rowNumber}<>"Hợp lệ",0,IF(AND(D${rowNumber}="Chi",L${rowNumber}="Ứng hộ cá nhân"),G${rowNumber},IF(D${rowNumber}="Bù ứng hộ",-G${rowNumber},IF(AND(D${rowNumber}="Hoàn chi",L${rowNumber}="Ứng hộ cá nhân"),-G${rowNumber},0))))`,
    colU: `=IF(J${rowNumber}<>"Hợp lệ",0,IF(D${rowNumber}="Chi",G${rowNumber},IF(D${rowNumber}="Hoàn chi",-G${rowNumber},0)))`,
  };
}

/**
 * Tạo máy chủ giả lập Google Sheets phản ánh ĐÚNG cấu trúc vận hành thực tế:
 * - KNA_Quy_chi_chung · Nhật ký quỹ: 21 cột A–U, Header hàng 7, dữ liệu hàng 8..757,
 *   750 ID cố định Q-000001..Q-000750 ở cột K, công thức thật ở C, J, R, S, T, U,
 *   Data Validation sống trên D, F, L, O, Q, và CẤM dùng :append (INSERT_ROWS) cho Nhật ký quỹ.
 * - KNA_Dau_tu: 4 tab riêng biệt (Giao dịch cổ phiếu, Tiền gửi, Giá đóng cửa, Danh mục tài khoản).
 */
export function createRealisticMockGoogleSheetsServer(options?: MockSheetsServerOptions) {
  const commonFundSpreadsheetId = '1REAL_KNA_QUY_CHI_CHUNG_V311';
  const investmentSpreadsheetId = '1REAL_KNA_DAU_TU_V311';
  const commonFundTabTitle = 'Nhật ký quỹ';

  // Khởi tạo lưới 21 cột A–U cho Nhật ký quỹ (hàng 1..757)
  const commonFundFormulaGrid: Array<Array<string | number>> = [];
  for (let r = 1; r <= COMMON_FUND_HEADER_ROW_NUMBER - 1; r += 1) {
    const metaRow = new Array<string | number>(COMMON_FUND_TOTAL_COLUMNS).fill('');
    if (r === 1) metaRow[1] = 'KNA GROUP — SỔ QUỸ CHI CHUNG (CẤU TRÚC THẬT 21 CỘT A–U)';
    if (r === 2) metaRow[1] = 'Header hàng 7 · 750 dòng ID cố định Q-000001..Q-000750 (hàng 8–757)';
    commonFundFormulaGrid.push(metaRow);
  }

  // Hàng 7: Header 21 cột
  const headerRow = [...COMMON_FUND_CANONICAL_HEADERS] as Array<string | number>;
  if (options?.corruptHeaderMode === 'missing_column') {
    headerRow[COMMON_FUND_COLUMNS.PAYMENT_SOURCE] = ''; // Xóa cột L
  } else if (options?.corruptHeaderMode === 'duplicate_column') {
    headerRow[COMMON_FUND_COLUMNS.BENEFICIARY_UNIT] = headerRow[COMMON_FUND_COLUMNS.EXPENSE_GROUP];
  }
  commonFundFormulaGrid.push(headerRow);

  // Hàng 8..757: 750 dòng cố định Q-000001..Q-000750 kèm công thức thật C, J, R, S, T, U
  const initialPopulated = options?.initialCommonFundPopulatedCount ?? 0;
  for (let offset = 0; offset < COMMON_FUND_MAX_CAPACITY_ROWS; offset += 1) {
    const rowNumber = COMMON_FUND_DATA_START_ROW + offset;
    const row = new Array<string | number>(COMMON_FUND_TOTAL_COLUMNS).fill('');
    const formulas = buildFormulaTemplatesForRow(rowNumber);
    row[COMMON_FUND_COLUMNS.FUND_TX_CODE] = formulas.colC;
    row[COMMON_FUND_COLUMNS.CHECK_STATUS] = formulas.colJ;
    row[COMMON_FUND_COLUMNS.FIXED_ID] = expectedFixedIdForRowNumber(rowNumber) ?? '';
    row[COMMON_FUND_COLUMNS.TX_CONTROL] = formulas.colR;
    row[COMMON_FUND_COLUMNS.FUND_CASH_DELTA] = formulas.colS;
    row[COMMON_FUND_COLUMNS.PERSONAL_ADVANCE_DELTA] = formulas.colT;
    row[COMMON_FUND_COLUMNS.NET_EXPENSE] = formulas.colU;

    if (offset < initialPopulated) {
      row[COMMON_FUND_COLUMNS.DATE] = '2026-12-01';
      row[COMMON_FUND_COLUMNS.TX_TYPE] = 'Chi';
      row[COMMON_FUND_COLUMNS.DESCRIPTION] = `Khoản chi hiện hữu #${offset + 1}`;
      row[COMMON_FUND_COLUMNS.EXPENSE_GROUP] = 'Văn phòng phẩm';
      row[COMMON_FUND_COLUMNS.AMOUNT] = 100000;
      row[COMMON_FUND_COLUMNS.VENDOR] = `NCC #${offset + 1}`;
      row[COMMON_FUND_COLUMNS.NOTE] = '';
      row[COMMON_FUND_COLUMNS.PAYMENT_SOURCE] = 'Tiền quỹ';
      row[COMMON_FUND_COLUMNS.COUNTER_STATEMENT_KEY] = '';
      row[COMMON_FUND_COLUMNS.VOUCHER_LINK] = '';
      row[COMMON_FUND_COLUMNS.BENEFICIARY_UNIT] = 'Hành chính';
      row[COMMON_FUND_COLUMNS.ORIGINAL_TX_ID] = '';
      row[COMMON_FUND_COLUMNS.VOUCHER_CONFIRMATION] = 'Chờ kiểm tra';
    }
    commonFundFormulaGrid.push(row);
  }

  // Khởi tạo 4 tab riêng cho KNA_Dau_tu
  const investmentTabs: Record<string, Array<Array<string | number>>> = {
    [INVESTMENT_TAB_DEFAULT_TITLES.stock_transactions]: [[...STOCK_TX_TAB_HEADERS]],
    [INVESTMENT_TAB_DEFAULT_TITLES.term_deposits]: [[...TERM_DEPOSIT_TAB_HEADERS]],
    [INVESTMENT_TAB_DEFAULT_TITLES.closing_prices]: [[...CLOSING_PRICE_TAB_HEADERS]],
    [INVESTMENT_TAB_DEFAULT_TITLES.investment_accounts]: [[...INVESTMENT_ACCOUNT_TAB_HEADERS]],
  };

  let dropOnceRemaining = Boolean(options?.dropResponseAfterBatchUpdateOnce);
  let forceInvalidCheckRemaining = Boolean(options?.forceInvalidCheckFormulaOnce);

  const batchUpdateLogs: Array<{ range: string; values: Array<Array<string | number>> }> = [];
  const appendLogs: Array<{ tabTitle: string; row: Array<string | number> }> = [];
  const forbiddenAppendAttempts: string[] = [];
  const protectedColumnOverwriteAttempts: Array<{ row: number; col: number }> = [];

  const evaluateCommonFundRowValues = (rowNumber: number): Array<string | number> => {
    const raw = commonFundFormulaGrid[rowNumber - 1];
    if (!raw) return [];
    if (rowNumber < COMMON_FUND_DATA_START_ROW || rowNumber > COMMON_FUND_DATA_END_ROW) {
      return [...raw];
    }
    const evaluated = [...raw];
    const dateVal = String(raw[COMMON_FUND_COLUMNS.DATE] ?? '').trim();
    const txTypeVal = String(raw[COMMON_FUND_COLUMNS.TX_TYPE] ?? '').trim();
    const descVal = String(raw[COMMON_FUND_COLUMNS.DESCRIPTION] ?? '').trim();
    const amountVal = Number(raw[COMMON_FUND_COLUMNS.AMOUNT] ?? 0);
    const paymentSourceVal = String(raw[COMMON_FUND_COLUMNS.PAYMENT_SOURCE] ?? '').trim();
    const voucherLinkVal = String(raw[COMMON_FUND_COLUMNS.VOUCHER_LINK] ?? '').trim();
    const voucherStatusVal = String(raw[COMMON_FUND_COLUMNS.VOUCHER_CONFIRMATION] ?? '').trim();
    const fixedIdVal = String(raw[COMMON_FUND_COLUMNS.FIXED_ID] ?? '').trim();

    const isEmptyBusiness = !dateVal && !txTypeVal && !descVal && (!amountVal || amountVal === 0);
    if (isEmptyBusiness) {
      evaluated[COMMON_FUND_COLUMNS.FUND_TX_CODE] = '';
      evaluated[COMMON_FUND_COLUMNS.CHECK_STATUS] = '';
      evaluated[COMMON_FUND_COLUMNS.TX_CONTROL] = '';
      evaluated[COMMON_FUND_COLUMNS.FUND_CASH_DELTA] = 0;
      evaluated[COMMON_FUND_COLUMNS.PERSONAL_ADVANCE_DELTA] = 0;
      evaluated[COMMON_FUND_COLUMNS.NET_EXPENSE] = 0;
      return evaluated;
    }

    const ym = dateVal.replace(/-/g, '').slice(0, 6) || '202612';
    evaluated[COMMON_FUND_COLUMNS.FUND_TX_CODE] = `QC-${ym}-${fixedIdVal.slice(-3)}`;

    const validTx = (DEFAULT_COMMON_FUND_VALIDATION_LISTS.txTypes as readonly string[]).includes(
      txTypeVal,
    );
    const validSource = (
      DEFAULT_COMMON_FUND_VALIDATION_LISTS.paymentSources as readonly string[]
    ).includes(paymentSourceVal);

    if (forceInvalidCheckRemaining) {
      forceInvalidCheckRemaining = false;
      evaluated[COMMON_FUND_COLUMNS.CHECK_STATUS] = 'Lỗi kiểm tra chứng từ';
      evaluated[COMMON_FUND_COLUMNS.TX_CONTROL] = 'Cần kiểm tra';
      evaluated[COMMON_FUND_COLUMNS.FUND_CASH_DELTA] = 0;
      evaluated[COMMON_FUND_COLUMNS.PERSONAL_ADVANCE_DELTA] = 0;
      evaluated[COMMON_FUND_COLUMNS.NET_EXPENSE] = 0;
      return evaluated;
    }

    const isValid = Boolean(dateVal && validTx && descVal && amountVal > 0 && validSource);
    evaluated[COMMON_FUND_COLUMNS.CHECK_STATUS] = isValid ? 'Hợp lệ' : 'Thiếu dữ liệu';
    evaluated[COMMON_FUND_COLUMNS.TX_CONTROL] = !isValid
      ? ''
      : voucherStatusVal === 'Từ chối'
        ? 'Từ chối'
        : voucherStatusVal === 'Đã xác nhận' && voucherLinkVal
          ? 'Đã đủ điều kiện chứng từ'
          : 'Đã ghi sổ';

    if (isValid) {
      const deltas = computeExpectedCommonFundDeltas({
        txType: txTypeVal as CommonFundTxType,
        paymentSource: paymentSourceVal as 'Tiền quỹ' | 'Ứng hộ cá nhân',
        amount: amountVal,
      });
      evaluated[COMMON_FUND_COLUMNS.FUND_CASH_DELTA] = deltas?.fundCashDelta ?? 0;
      evaluated[COMMON_FUND_COLUMNS.PERSONAL_ADVANCE_DELTA] = deltas?.personalAdvanceDelta ?? 0;
      evaluated[COMMON_FUND_COLUMNS.NET_EXPENSE] = deltas?.netExpense ?? 0;
    } else {
      evaluated[COMMON_FUND_COLUMNS.FUND_CASH_DELTA] = 0;
      evaluated[COMMON_FUND_COLUMNS.PERSONAL_ADVANCE_DELTA] = 0;
      evaluated[COMMON_FUND_COLUMNS.NET_EXPENSE] = 0;
    }

    return evaluated;
  };

  const buildDataValidationRowCells = () => {
    const cells = new Array<Record<string, unknown>>(COMMON_FUND_TOTAL_COLUMNS)
      .fill(null as unknown as Record<string, unknown>)
      .map(() => ({}));
    const setList = (colIdx: number, list: readonly string[]) => {
      cells[colIdx] = {
        dataValidation: {
          condition: {
            type: 'ONE_OF_LIST',
            values: list.map((v) => ({ userEnteredValue: v })),
          },
        },
      };
    };
    setList(COMMON_FUND_COLUMNS.TX_TYPE, DEFAULT_COMMON_FUND_VALIDATION_LISTS.txTypes);
    setList(COMMON_FUND_COLUMNS.EXPENSE_GROUP, DEFAULT_COMMON_FUND_VALIDATION_LISTS.expenseGroups);
    setList(COMMON_FUND_COLUMNS.PAYMENT_SOURCE, DEFAULT_COMMON_FUND_VALIDATION_LISTS.paymentSources);
    setList(
      COMMON_FUND_COLUMNS.BENEFICIARY_UNIT,
      DEFAULT_COMMON_FUND_VALIDATION_LISTS.beneficiaryUnits,
    );
    setList(
      COMMON_FUND_COLUMNS.VOUCHER_CONFIRMATION,
      DEFAULT_COMMON_FUND_VALIDATION_LISTS.voucherStatuses,
    );
    return cells;
  };

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method || 'GET').toUpperCase();
    const isCommonFund = url.includes(commonFundSpreadsheetId);
    const isInvestment = url.includes(investmentSpreadsheetId);

    if (!isCommonFund && !isInvestment) {
      return new Response('Unknown spreadsheetId', { status: 404 });
    }

    // 1. Metadata endpoint (sheets + protectedRanges + live dataValidation)
    if (method === 'GET' && url.includes('fields=')) {
      if (isCommonFund) {
        const protectedColIndices = [
          COMMON_FUND_COLUMNS.FUND_TX_CODE,
          COMMON_FUND_COLUMNS.CHECK_STATUS,
          COMMON_FUND_COLUMNS.FIXED_ID,
          COMMON_FUND_COLUMNS.TX_CONTROL,
          COMMON_FUND_COLUMNS.FUND_CASH_DELTA,
          COMMON_FUND_COLUMNS.PERSONAL_ADVANCE_DELTA,
          COMMON_FUND_COLUMNS.NET_EXPENSE,
        ];
        return new Response(
          JSON.stringify({
            sheets: [
              {
                properties: { sheetId: 101, title: commonFundTabTitle },
                protectedRanges: protectedColIndices.map((col) => ({
                  range: { startColumnIndex: col, endColumnIndex: col + 1 },
                })),
                data: [
                  {
                    rowData: [{ values: buildDataValidationRowCells() }],
                  },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      // Investment metadata (4 tabs)
      return new Response(
        JSON.stringify({
          sheets: Object.keys(investmentTabs).map((title, idx) => ({
            properties: { sheetId: 200 + idx, title },
            protectedRanges: [],
          })),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // 2. values:batchUpdate (targeted cell writes)
    if (method === 'POST' && url.includes('/values:batchUpdate')) {
      if (options?.batchUpdateDelayMs) {
        await new Promise((r) => setTimeout(r, options.batchUpdateDelayMs));
      }
      const body = JSON.parse(String(init?.body || '{}')) as {
        data?: Array<{ range: string; values: Array<Array<string | number>> }>;
      };
      const items = body.data ?? [];
      const protectedSet = new Set<number>([
        COMMON_FUND_COLUMNS.FUND_TX_CODE,
        COMMON_FUND_COLUMNS.CHECK_STATUS,
        COMMON_FUND_COLUMNS.FIXED_ID,
        COMMON_FUND_COLUMNS.TX_CONTROL,
        COMMON_FUND_COLUMNS.FUND_CASH_DELTA,
        COMMON_FUND_COLUMNS.PERSONAL_ADVANCE_DELTA,
        COMMON_FUND_COLUMNS.NET_EXPENSE,
      ]);

      for (const item of items) {
        batchUpdateLogs.push({ range: item.range, values: item.values });
        const parsed = parseA1Range(item.range);
        if (isCommonFund && parsed.tabTitle === commonFundTabTitle) {
          for (let rOff = 0; rOff < item.values.length; rOff += 1) {
            const targetRowNum = parsed.startRow + rOff;
            const gridRow = commonFundFormulaGrid[targetRowNum - 1];
            if (!gridRow) continue;
            const vals = item.values[rOff] ?? [];
            for (let cOff = 0; cOff < vals.length; cOff += 1) {
              const colIdx = parsed.startCol + cOff;
              if (protectedSet.has(colIdx)) {
                protectedColumnOverwriteAttempts.push({ row: targetRowNum, col: colIdx });
                return new Response(
                  JSON.stringify({
                    error: { message: `Attempted to overwrite protected column index ${colIdx}` },
                  }),
                  { status: 400, headers: { 'Content-Type': 'application/json' } },
                );
              }
              gridRow[colIdx] = vals[cOff];
            }
          }
        } else if (isInvestment && investmentTabs[parsed.tabTitle]) {
          const grid = investmentTabs[parsed.tabTitle];
          for (let rOff = 0; rOff < item.values.length; rOff += 1) {
            const targetRowNum = parsed.startRow + rOff;
            while (grid.length < targetRowNum) {
              grid.push([]);
            }
            const vals = item.values[rOff] ?? [];
            for (let cOff = 0; cOff < vals.length; cOff += 1) {
              grid[targetRowNum - 1][parsed.startCol + cOff] = vals[cOff];
            }
          }
        }
      }

      // Mô phỏng mất mạng SAU KHI Google Sheets đã ghi thành công!
      if (dropOnceRemaining) {
        dropOnceRemaining = false;
        throw new Error('ECONNRESET: Mất kết nối sau khi máy chủ Google Sheets đã ghi dữ liệu');
      }

      return new Response(
        JSON.stringify({
          totalUpdatedRows: 1,
          totalUpdatedCells: items.reduce((s, i) => s + (i.values[0]?.length ?? 0), 0),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // 3. :append (CẤM dùng cho Nhật ký quỹ; chỉ dùng cho 4 tab KNA_Dau_tu)
    if (method === 'POST' && url.includes(':append')) {
      const decoded = decodeURIComponent(url);
      const rangeMatch = decoded.match(/\/values\/([^:?]+):append/);
      const parsed = parseA1Range(rangeMatch ? rangeMatch[1] : '');
      if (isCommonFund) {
        forbiddenAppendAttempts.push(decoded);
        return new Response(
          JSON.stringify({
            error: { message: 'CẤM dùng :append (INSERT_ROWS) trên Nhật ký quỹ!' },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
      }
      const grid = investmentTabs[parsed.tabTitle];
      if (!grid) {
        return new Response('Unknown investment tab', { status: 404 });
      }
      const body = JSON.parse(String(init?.body || '{}')) as {
        values?: Array<Array<string | number>>;
      };
      const rowToAdd = [...(body.values?.[0] ?? [])];
      grid.push(rowToAdd);
      appendLogs.push({ tabTitle: parsed.tabTitle, row: rowToAdd });
      const newRowNum = grid.length;
      const lastCol = String.fromCharCode(64 + Math.max(1, rowToAdd.length));
      return new Response(
        JSON.stringify({
          updates: {
            updatedRange: `'${parsed.tabTitle}'!A${newRowNum}:${lastCol}${newRowNum}`,
            updatedRows: 1,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // 4. GET values/{range}
    if (method === 'GET' && url.includes('/values/')) {
      const decoded = decodeURIComponent(url);
      const rangeMatch = decoded.match(/\/values\/([^?]+)/);
      const parsed = parseA1Range(rangeMatch ? rangeMatch[1] : '');
      const isFormulaRender = decoded.includes('valueRenderOption=FORMULA');

      if (isCommonFund && parsed.tabTitle === commonFundTabTitle) {
        const startRow = Math.max(1, parsed.startRow);
        const endRow = Math.min(commonFundFormulaGrid.length, parsed.endRow);
        const resultRows: Array<Array<string | number>> = [];
        for (let r = startRow; r <= endRow; r += 1) {
          const fullRow = isFormulaRender
            ? commonFundFormulaGrid[r - 1]
            : evaluateCommonFundRowValues(r);
          resultRows.push(fullRow.slice(parsed.startCol, parsed.endCol + 1));
        }
        return new Response(JSON.stringify({ values: resultRows }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (isInvestment && investmentTabs[parsed.tabTitle]) {
        const grid = investmentTabs[parsed.tabTitle];
        const startRow = Math.max(1, parsed.startRow);
        const endRow = Math.min(grid.length, parsed.endRow);
        const resultRows: Array<Array<string | number>> = [];
        for (let r = startRow; r <= endRow; r += 1) {
          resultRows.push((grid[r - 1] ?? []).slice(parsed.startCol, parsed.endCol + 1));
        }
        return new Response(JSON.stringify({ values: resultRows }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }

    return new Response(`Unhandled mock request: ${method} ${url}`, { status: 404 });
  };

  return {
    commonFundSpreadsheetId,
    investmentSpreadsheetId,
    commonFundSheetUrl: `https://docs.google.com/spreadsheets/d/${commonFundSpreadsheetId}/edit#gid=101`,
    investmentSheetUrl: `https://docs.google.com/spreadsheets/d/${investmentSpreadsheetId}/edit#gid=200`,
    commonFundTabTitle,
    commonFundFormulaGrid,
    evaluateCommonFundRowValues,
    investmentTabs,
    batchUpdateLogs,
    appendLogs,
    forbiddenAppendAttempts,
    protectedColumnOverwriteAttempts,
    fetchImpl,
  };
}
