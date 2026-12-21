import { describe, expect, it } from 'vitest';
import {
  applyPatchToDraft,
  buildExpenseSheetRowForHeaders,
  buildInvestmentSheetRowForHeaders,
  parseQuickEntryByRules,
  parseVietnameseDateToken,
  parseVietnameseShorthandAmount,
  type QuickExpenseDraft,
  type QuickInvestmentDraft,
} from './quickEntryParser.ts';
import type { ExpenseRecord, InvestmentRecord, LegalEntity } from './types.ts';

const TEST_ENTITIES: LegalEntity[] = [
  {
    id: 'KNA-HOLDINGS',
    code: 'HOLDINGS',
    name: 'Công ty Cổ phần KNA Holdings',
    shortName: 'KNA Holdings',
    taxCode: '0109000001',
  },
  {
    id: 'K-CAPITAL',
    code: 'KCAP',
    name: 'Công ty Cổ phần Đầu tư K Capital',
    shortName: 'K Capital',
    taxCode: '0109000002',
  },
];

describe('Quick-Entry Vietnamese Shorthand Parser & Sheet Row Mapper', () => {
  it('parses diverse Vietnamese financial shorthand amounts accurately without misreading dates or yields', () => {
    expect(parseVietnameseShorthandAmount('chi 4.5tr tiền điện').amount).toBe(4_500_000);
    expect(parseVietnameseShorthandAmount('vừa chuyển 2tr8 tiền mạng VNPT').amount).toBe(2_800_000);
    expect(parseVietnameseShorthandAmount('chi 350k mua nước uống ngày 25/12').amount).toBe(350_000);
    expect(parseVietnameseShorthandAmount('dt 1.2ty ccq VCBF 5.2%').amount).toBe(1_200_000_000);
    expect(parseVietnameseShorthandAmount('dt 1 tỷ 5 gửi VCB 6 tháng 5.6%').amount).toBe(1_500_000_000);
    expect(parseVietnameseShorthandAmount('chi 18.500.000 thuê vp').amount).toBe(18_500_000);
  });

  it('parses Vietnamese relative and calendar dates correctly', () => {
    expect(parseVietnameseDateToken('chi 500k hôm nay', '2026-12-21').dateISO).toBe('2026-12-21');
    expect(parseVietnameseDateToken('chi 500k hôm qua', '2026-12-21').dateISO).toBe('2026-12-20');
    expect(parseVietnameseDateToken('chi 18tr thuê vp 25/12', '2026-12-21').dateISO).toBe('2026-12-25');
  });

  it('parses a complete 1-line recurring expense shorthand from Chị A with zero missing fields', () => {
    const res = parseQuickEntryByRules({
      message: 'chi 4.5tr tiền điện văn phòng EVN Holdings tháng',
      currentDraft: null,
      preferredMode: 'expense',
      entities: TEST_ENTITIES,
      referenceDateISO: '2026-12-21',
    });

    expect(res.detectedMode).toBe('expense');
    expect(res.isComplete).toBe(true);
    expect(res.missingFields).toHaveLength(0);
    const draft = res.draft as QuickExpenseDraft;
    expect(draft.amount).toBe(4_500_000);
    expect(draft.entityId).toBe('KNA-HOLDINGS');
    expect(draft.vendor).toBe('EVN');
    expect(draft.category).toBe('Điện nước & Tiện ích');
    expect(draft.recurrenceType).toBe('recurring');
    expect(draft.recurrenceCycle).toBe('Hàng tháng');
    expect(draft.paidNow).toBe(true);
  });

  it('detects missing entity in natural Vietnamese expense chat and merges follow-up reply cleanly', () => {
    const turn1 = parseQuickEntryByRules({
      message: 'vừa chuyển 2tr8 tiền internet VNPT tháng này',
      currentDraft: null,
      preferredMode: 'expense',
      entities: TEST_ENTITIES,
      referenceDateISO: '2026-12-21',
    });

    expect(turn1.isComplete).toBe(false);
    expect(turn1.missingFields.map((m) => m.field)).toEqual(['entityId']);
    expect(turn1.missingFields[0].suggestions.length).toBe(2);

    // User replies only with entity shorthand in turn 2
    const turn2 = parseQuickEntryByRules({
      message: 'K Capital',
      currentDraft: turn1.draft,
      preferredMode: 'expense',
      entities: TEST_ENTITIES,
      referenceDateISO: '2026-12-21',
    });

    expect(turn2.isComplete).toBe(true);
    const draft = turn2.draft as QuickExpenseDraft;
    expect(draft.amount).toBe(2_800_000);
    expect(draft.vendor).toBe('VNPT');
    expect(draft.entityId).toBe('K-CAPITAL');
  });

  it('parses a complete 1-line idle-cash investment shorthand including maturity date & withdraw action', () => {
    const res = parseQuickEntryByRules({
      message: 'dt 500tr gửi VCB 3t 5.2% Holdings rút gốc',
      currentDraft: null,
      preferredMode: 'investment',
      entities: TEST_ENTITIES,
      referenceDateISO: '2026-12-21',
    });

    expect(res.detectedMode).toBe('investment');
    expect(res.isComplete).toBe(true);
    const draft = res.draft as QuickInvestmentDraft;
    expect(draft.principalAmount).toBe(500_000_000);
    expect(draft.assetClass).toBe('term_deposit');
    expect(draft.institution).toBe('Vietcombank (VCB)');
    expect(draft.expectedYieldPct).toBe(5.2);
    expect(draft.entityId).toBe('KNA-HOLDINGS');
    expect(draft.maturityDate).toBe('2027-03-21');
    expect(draft.maturityAction).toBe('withdraw');
    expect(draft.createMaturityCashflow).toBe(true);
  });

  it('asks only for missing entity on open-ended equity fund investment and completes via quick-tap patch', () => {
    const turn1 = parseQuickEntryByRules({
      message: 'dt 1.2ty ccq VCBF',
      currentDraft: null,
      preferredMode: 'investment',
      entities: TEST_ENTITIES,
      referenceDateISO: '2026-12-21',
    });

    expect(turn1.isComplete).toBe(false);
    expect(turn1.missingFields.map((m) => m.field)).toEqual(['entityId']);

    const patched = applyPatchToDraft(turn1.draft, { entityId: 'K-CAPITAL' }, TEST_ENTITIES);
    expect(patched.isComplete).toBe(true);
    expect((patched.draft as QuickInvestmentDraft).entityId).toBe('K-CAPITAL');
  });

  it('maps ExpenseRecord and InvestmentRecord onto existing Google Sheets headers without adding or shifting columns', () => {
    const expenseHeaders = [
      'STT',
      'Mã khoản chi',
      'Pháp nhân',
      'Nhà cung cấp',
      'Nhóm chi phí',
      'Nội dung',
      'Ngày phát sinh',
      'Theo kế hoạch',
      'Kiểu phát sinh',
      'Chu kỳ lặp',
      'Số dự kiến',
      'Đã chi lũy kế',
      'Ngày chi gần nhất',
      'KNA_ROW_ID',
    ];
    const exp: ExpenseRecord = {
      id: 'cp-sh-KNA-CP-1234',
      knaRowId: 'KNA-CP-1234567890AB',
      code: 'CP-TX-261221-ABCD',
      entityId: 'KNA-HOLDINGS',
      sourceRole: 'shared_fund',
      department: 'Hành chính',
      vendor: 'EVN',
      category: 'Điện nước & Tiện ích',
      description: 'Tiền điện văn phòng',
      incurredDate: '2026-12-21',
      planType: 'planned',
      recurrenceType: 'recurring',
      recurrenceCycle: 'Hàng tháng',
      costBehavior: 'variable',
      dueDate: '2026-12-21',
      plannedAmount: 4_500_000,
      incurredAmount: 4_500_000,
      confirmedUnpaid: false,
      actualPaidAmount: 4_500_000,
      latestPaymentDate: '2026-12-21',
      status: 'paid',
      version: 1,
      updatedAt: '2026-12-21T00:00:00.000Z',
    };

    const mappedExp = buildExpenseSheetRowForHeaders(expenseHeaders, exp, TEST_ENTITIES);
    expect(mappedExp.rowValues).toHaveLength(expenseHeaders.length);
    expect(mappedExp.rowValues[0]).toBe('');
    expect(mappedExp.rowValues[1]).toBe('CP-TX-261221-ABCD');
    expect(mappedExp.rowValues[2]).toBe('KNA Holdings');
    expect(mappedExp.rowValues[3]).toBe('EVN');
    expect(mappedExp.rowValues[10]).toBe('4500000');
    expect(mappedExp.rowValues[11]).toBe('4500000');
    expect(mappedExp.rowValues[13]).toBe('KNA-CP-1234567890AB');

    const invHeaders = [
      'Mã khoản',
      'Tên khoản đầu tư',
      'Pháp nhân',
      'Loại tài sản',
      'Tổ chức',
      'Vốn gốc',
      'Giá trị hiện tại',
      'Lợi suất',
      'Ngày giải ngân',
      'Ngày đáo hạn',
      'KNA_ROW_ID',
    ];
    const inv: InvestmentRecord = {
      id: 'inv-sh-KNA-DT-1234',
      knaRowId: 'KNA-DT-1234567890AB',
      code: 'DT-NR-261221-XY12',
      entityId: 'K-CAPITAL',
      assetClass: 'term_deposit',
      name: 'Tiền gửi kỳ hạn · Vietcombank (VCB) · 3 tháng',
      institution: 'Vietcombank (VCB)',
      principalAmount: 500_000_000,
      currentValue: 500_000_000,
      expectedYieldPct: 5.2,
      realizedIncome: 0,
      startDate: '2026-12-21',
      maturityDate: '2027-03-21',
      maturityAction: 'withdraw',
      status: 'active',
      updatedAt: '2026-12-21T00:00:00.000Z',
    };

    const mappedInv = buildInvestmentSheetRowForHeaders(invHeaders, inv, TEST_ENTITIES);
    expect(mappedInv.rowValues).toHaveLength(invHeaders.length);
    expect(mappedInv.rowValues[0]).toBe('DT-NR-261221-XY12');
    expect(mappedInv.rowValues[2]).toBe('K Capital');
    expect(mappedInv.rowValues[5]).toBe('500000000');
    expect(mappedInv.rowValues[7]).toBe('5.2%');
    expect(mappedInv.rowValues[10]).toBe('KNA-DT-1234567890AB');
  });
});
