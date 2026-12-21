import { GoogleGenAI } from '@google/genai';
import { addDaysISO, addMonthsISO } from '../domain/engine.ts';
import {
  buildAssetClassLabel,
  createEmptyExpenseDraft,
  createEmptyInvestmentDraft,
  finalizeParseResult,
  parseQuickEntryByRules,
  type QuickEntryDraft,
  type QuickEntryMode,
  type QuickEntryParseResult,
  type QuickExpenseDraft,
  type QuickInvestmentDraft,
} from '../domain/quickEntryParser.ts';
import type { InvestmentAssetClass, LegalEntity } from '../domain/types.ts';

interface GeminiQuickEntryExtraction {
  mode?: QuickEntryMode;
  entityId?: string | null;
  amountVnd?: number | null;
  dateISO?: string | null;
  vendor?: string | null;
  category?: string | null;
  description?: string | null;
  paidNow?: boolean | null;
  planType?: 'planned' | 'unplanned' | null;
  recurrenceType?: 'recurring' | 'one_off' | null;
  recurrenceCycle?: string | null;
  costBehavior?: 'fixed' | 'variable' | null;
  assetClass?: InvestmentAssetClass | null;
  investmentName?: string | null;
  institution?: string | null;
  expectedYieldPct?: number | null;
  tenorMonths?: number | null;
  tenorDays?: number | null;
  maturityDateISO?: string | null;
  maturityAction?: 'rollover' | 'withdraw' | 'none' | null;
  note?: string | null;
  assistantReply?: string | null;
}

const EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    mode: { type: 'string', enum: ['expense', 'investment'] },
    entityId: { type: 'string' },
    amountVnd: { type: 'number' },
    dateISO: { type: 'string' },
    vendor: { type: 'string' },
    category: { type: 'string' },
    description: { type: 'string' },
    paidNow: { type: 'boolean' },
    planType: { type: 'string', enum: ['planned', 'unplanned'] },
    recurrenceType: { type: 'string', enum: ['recurring', 'one_off'] },
    recurrenceCycle: { type: 'string' },
    costBehavior: { type: 'string', enum: ['fixed', 'variable'] },
    assetClass: {
      type: 'string',
      enum: ['term_deposit', 'bond', 'equity_fund', 'capital_project'],
    },
    investmentName: { type: 'string' },
    institution: { type: 'string' },
    expectedYieldPct: { type: 'number' },
    tenorMonths: { type: 'number' },
    tenorDays: { type: 'number' },
    maturityDateISO: { type: 'string' },
    maturityAction: { type: 'string', enum: ['rollover', 'withdraw', 'none'] },
    note: { type: 'string' },
    assistantReply: { type: 'string' },
  },
};

function isValidIsoDate(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function parseQuickEntryWithGeminiHybrid(params: {
  message: string;
  currentDraft: QuickEntryDraft | null;
  preferredMode: QuickEntryMode;
  entities: LegalEntity[];
  referenceDateISO: string;
  recentVendors?: string[];
  recentCategories?: string[];
}): Promise<QuickEntryParseResult> {
  const {
    message,
    currentDraft,
    preferredMode,
    entities,
    referenceDateISO,
    recentVendors = [],
    recentCategories = [],
  } = params;

  const rulesBaseline = parseQuickEntryByRules({
    message,
    currentDraft,
    preferredMode,
    entities,
    referenceDateISO,
  });

  const ai = getGeminiClient();
  if (!ai) {
    return rulesBaseline;
  }

  try {
    const entityCatalog = entities.map((e) => ({
      id: e.id,
      code: e.code,
      shortName: e.shortName,
      name: e.name,
    }));

    const systemInstruction = [
      'Bạn là bộ bóc tách dữ liệu nhập liệu tài chính siêu gọn cho hệ thống KNA Finance Hub (KNA Group & K Capital).',
      'Nhiệm vụ: Đọc tin nhắn tiếng Việt tự nhiên hoặc cú pháp viết tắt của người phụ trách (Chi phí thường xuyên của chị A hoặc Đầu tư tiền nhàn rỗi) và hợp nhất vào phiếu nháp hiện tại.',
      'Quy tắc bắt buộc:',
      '1. Chỉ trả về JSON hợp lệ theo schema. Không bịa thông tin không có trong tin nhắn hoặc phiếu nháp.',
      '2. Quy đổi chính xác tiền Việt sang số nguyên VND (VD: 4.5tr / 4tr5 -> 4500000, 350k -> 350000, 1.2ty -> 1200000000).',
      '3. Chỉ chọn entityId có trong danh sách pháp nhân được cung cấp; nếu người dùng chưa nêu pháp nhân, bỏ trống entityId.',
      '4. Ngày hiện tại là ' + referenceDateISO + '. Nếu nêu "hôm nay" dùng ngày hiện tại, "hôm qua" lùi 1 ngày, "25/12" lấy năm ' + referenceDateISO.slice(0, 4) + '.',
      '5. Với Chi phí thường xuyên: mặc định recurrenceType="recurring", recurrenceCycle="Hàng tháng", paidNow=true trừ khi người dùng ghi "chưa chi/dự kiến/lên lịch" hoặc "một lần".',
      '6. Với Đầu tư tài chính: term_deposit (tiền gửi kỳ hạn/tiết kiệm), bond (trái phiếu), equity_fund (CCQ/quỹ mở/cổ phiếu), capital_project (góp vốn dự án).',
      '7. Viết assistantReply ngắn gọn (1-2 câu tiếng Việt thân thiện), xác nhận phần đã hiểu và chỉ hỏi ngắn gọn các trường còn thiếu.',
    ].join('\n');

    const userPayload = JSON.stringify({
      userMessage: message,
      preferredMode,
      referenceDateISO,
      entities: entityCatalog,
      recentVendors: recentVendors.slice(0, 15),
      recentCategories: recentCategories.slice(0, 15),
      currentDraft,
      rulesHint: rulesBaseline.draft,
    });

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction: systemInstruction,
      input: userPayload,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: EXTRACTION_SCHEMA,
      },
    });

    const outputs = (interaction as { outputs?: Array<{ type?: string; text?: string }> }).outputs ?? [];
    const textOutput = outputs.find((o) => o.type === 'text' && typeof o.text === 'string')?.text;
    if (!textOutput) {
      return rulesBaseline;
    }

    const parsed = JSON.parse(textOutput) as GeminiQuickEntryExtraction;
    const validEntityIds = new Set(entities.map((e) => e.id));
    const resolvedMode: QuickEntryMode =
      parsed.mode === 'expense' || parsed.mode === 'investment'
        ? parsed.mode
        : rulesBaseline.detectedMode;

    if (resolvedMode === 'expense') {
      const merged: QuickExpenseDraft =
        rulesBaseline.draft.mode === 'expense'
          ? { ...rulesBaseline.draft }
          : createEmptyExpenseDraft(referenceDateISO);

      if (parsed.entityId && validEntityIds.has(parsed.entityId)) {
        merged.entityId = parsed.entityId;
      }
      if (typeof parsed.amountVnd === 'number' && Number.isFinite(parsed.amountVnd) && parsed.amountVnd > 0) {
        merged.amount = Math.round(parsed.amountVnd);
      }
      if (isValidIsoDate(parsed.dateISO)) {
        merged.incurredDate = parsed.dateISO.trim();
        merged.dueDate = parsed.dateISO.trim();
      }
      if (typeof parsed.vendor === 'string' && parsed.vendor.trim().length >= 2) {
        merged.vendor = parsed.vendor.trim().slice(0, 140);
      }
      if (typeof parsed.category === 'string' && parsed.category.trim().length >= 2) {
        merged.category = parsed.category.trim().slice(0, 90);
      }
      if (typeof parsed.description === 'string' && parsed.description.trim().length >= 2) {
        merged.description = parsed.description.trim().slice(0, 220);
      }
      if (typeof parsed.paidNow === 'boolean') {
        merged.paidNow = parsed.paidNow;
      }
      if (parsed.planType === 'planned' || parsed.planType === 'unplanned') {
        merged.planType = parsed.planType;
      }
      if (parsed.recurrenceType === 'recurring' || parsed.recurrenceType === 'one_off') {
        merged.recurrenceType = parsed.recurrenceType;
      }
      if (typeof parsed.recurrenceCycle === 'string' && parsed.recurrenceCycle.trim()) {
        merged.recurrenceCycle = parsed.recurrenceCycle.trim().slice(0, 60);
      }
      if (parsed.costBehavior === 'fixed' || parsed.costBehavior === 'variable') {
        merged.costBehavior = parsed.costBehavior;
      }
      if (!merged.vendor && merged.description) {
        merged.vendor = merged.description.slice(0, 60);
      }

      return finalizeParseResult(
        merged,
        'expense',
        entities,
        rulesBaseline.extractedHighlights,
        'gemini_hybrid',
        typeof parsed.assistantReply === 'string' ? parsed.assistantReply : undefined,
      );
    }

    // Investment merge
    const merged: QuickInvestmentDraft =
      rulesBaseline.draft.mode === 'investment'
        ? { ...rulesBaseline.draft }
        : createEmptyInvestmentDraft(referenceDateISO);

    if (parsed.entityId && validEntityIds.has(parsed.entityId)) {
      merged.entityId = parsed.entityId;
    }
    if (typeof parsed.amountVnd === 'number' && Number.isFinite(parsed.amountVnd) && parsed.amountVnd > 0) {
      merged.principalAmount = Math.round(parsed.amountVnd);
    }
    if (isValidIsoDate(parsed.dateISO)) {
      merged.startDate = parsed.dateISO.trim();
    }
    if (
      parsed.assetClass === 'term_deposit' ||
      parsed.assetClass === 'bond' ||
      parsed.assetClass === 'equity_fund' ||
      parsed.assetClass === 'capital_project'
    ) {
      merged.assetClass = parsed.assetClass;
    }
    if (typeof parsed.institution === 'string' && parsed.institution.trim().length >= 2) {
      merged.institution = parsed.institution.trim().slice(0, 140);
    }
    if (typeof parsed.investmentName === 'string' && parsed.investmentName.trim().length >= 2) {
      merged.name = parsed.investmentName.trim().slice(0, 180);
    }
    if (
      typeof parsed.expectedYieldPct === 'number' &&
      Number.isFinite(parsed.expectedYieldPct) &&
      parsed.expectedYieldPct >= 0 &&
      parsed.expectedYieldPct <= 100
    ) {
      merged.expectedYieldPct = Math.round(parsed.expectedYieldPct * 100) / 100;
    }
    if (
      typeof parsed.tenorMonths === 'number' &&
      Number.isFinite(parsed.tenorMonths) &&
      parsed.tenorMonths >= 1 &&
      parsed.tenorMonths <= 60
    ) {
      merged.tenorMonths = Math.round(parsed.tenorMonths);
      merged.tenorDays = null;
      merged.maturityDate = addMonthsISO(
        merged.startDate || referenceDateISO,
        merged.tenorMonths,
        'end_of_month_clamp',
      );
    } else if (
      typeof parsed.tenorDays === 'number' &&
      Number.isFinite(parsed.tenorDays) &&
      parsed.tenorDays >= 1 &&
      parsed.tenorDays <= 365
    ) {
      merged.tenorDays = Math.round(parsed.tenorDays);
      merged.tenorMonths = null;
      merged.maturityDate = addDaysISO(merged.startDate || referenceDateISO, merged.tenorDays);
    }
    if (isValidIsoDate(parsed.maturityDateISO)) {
      merged.maturityDate = parsed.maturityDateISO.trim();
    }
    if (
      parsed.maturityAction === 'rollover' ||
      parsed.maturityAction === 'withdraw' ||
      parsed.maturityAction === 'none'
    ) {
      merged.maturityAction = parsed.maturityAction;
      if (parsed.maturityAction === 'withdraw') {
        merged.createMaturityCashflow = true;
      }
    }
    if (typeof parsed.note === 'string' && parsed.note.trim()) {
      merged.note = parsed.note.trim().slice(0, 350);
    }
    if (!merged.name && merged.assetClass && merged.institution) {
      merged.name = `${buildAssetClassLabel(merged.assetClass)} · ${merged.institution}${
        merged.tenorMonths ? ` · ${merged.tenorMonths} tháng` : ''
      }`;
    }

    return finalizeParseResult(
      merged,
      'investment',
      entities,
      rulesBaseline.extractedHighlights,
      'gemini_hybrid',
      typeof parsed.assistantReply === 'string' ? parsed.assistantReply : undefined,
    );
  } catch (err) {
    console.warn('[quickEntryAi] Gemini parse fallback to rules:', err instanceof Error ? err.message : err);
    return rulesBaseline;
  }
}
