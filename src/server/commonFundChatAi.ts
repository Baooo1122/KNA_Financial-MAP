// ============================================================================
// KNA FINANCE HUB — SERVER-SIDE GEMINI CHAT PARSER FOR COMMON FUND
// Uses @google/genai Interactions API (gemini-helium, store: false, strict JSON
// response_format) with optional multimodal receipt/bill image extraction.
// ============================================================================

import { GoogleGenAI } from '@google/genai';
import {
  coerceBeneficiaryUnit,
  coerceExpenseGroup,
  parseCommonFundChatByRules,
  type CommonFundChatDraft,
  type CommonFundChatParseResult,
} from '../domain/commonFundChat.ts';
import {
  COMMON_FUND_BENEFICIARY_UNITS,
  COMMON_FUND_EXPENSE_GROUPS,
  type CommonFundOperationKind,
} from '../domain/commonFundSchema.ts';
import type { LegalEntity } from '../domain/types.ts';

interface GeminiCommonFundExtraction {
  operationKind?: CommonFundOperationKind | null;
  alreadyPaidByEmployee?: boolean | null;
  dateISO?: string | null;
  entityId?: string | null;
  amountVnd?: number | null;
  description?: string | null;
  expenseGroup?: string | null;
  beneficiaryUnit?: string | null;
  vendor?: string | null;
  voucherLink?: string | null;
  originalTxId?: string | null;
  note?: string | null;
  employeeNameHint?: string | null;
  assistantReply?: string | null;
}

const COMMON_FUND_CHAT_EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    operationKind: {
      type: 'string',
      enum: [
        'personal_advance_expense',
        'actual_fund_expense',
        'advance_reimbursement',
        'expense_refund',
        'planned_unpaid',
      ],
    },
    alreadyPaidByEmployee: { type: 'boolean' },
    dateISO: { type: 'string' },
    entityId: { type: 'string' },
    amountVnd: { type: 'number' },
    description: { type: 'string' },
    expenseGroup: {
      type: 'string',
      enum: [...COMMON_FUND_EXPENSE_GROUPS],
    },
    beneficiaryUnit: {
      type: 'string',
      enum: [...COMMON_FUND_BENEFICIARY_UNITS],
    },
    vendor: { type: 'string' },
    voucherLink: { type: 'string' },
    originalTxId: { type: 'string' },
    note: { type: 'string' },
    employeeNameHint: { type: 'string' },
    assistantReply: { type: 'string' },
  },
  required: ['description', 'expenseGroup', 'beneficiaryUnit', 'assistantReply'],
};

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function isValidIsoDate(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
}

function getGeminiServerClient(): GoogleGenAI | null {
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

export async function parseCommonFundChatWithGeminiHybrid(params: {
  message: string;
  imageBase64?: string | null;
  imageMimeType?: string | null;
  currentDraft?: CommonFundChatDraft | null;
  entities: LegalEntity[];
  referenceDateISO: string;
  defaultEntityId: string;
  actorName?: string;
  currentFundBalanceVnd?: number | null;
}): Promise<CommonFundChatParseResult> {
  const {
    message,
    imageBase64,
    imageMimeType,
    currentDraft,
    entities,
    referenceDateISO,
    defaultEntityId,
    actorName,
    currentFundBalanceVnd,
  } = params;

  const rulesBaseline = parseCommonFundChatByRules({
    message,
    currentDraft,
    entities,
    referenceDateISO,
    defaultEntityId,
    actorName,
  });

  const ai = getGeminiServerClient();
  if (!ai) {
    return {
      ...rulesBaseline,
      warning: imageBase64
        ? 'Chưa có kết nối AI để đọc ảnh hóa đơn; hệ thống đã bóc tách tự động phần nội dung văn bản.'
        : undefined,
    };
  }

  try {
    const systemInstruction = [
      'Bạn là trợ lý bóc tách giao dịch Quỹ chi chung (KNA_Quy_chi_chung) cho doanh nghiệp KNA.',
      'Bối cảnh vận hành thực tế của công ty:',
      '- Phần lớn giao dịch là nhân viên tự ứng trước tiền cá nhân (operationKind = "personal_advance_expense"), sau đó khi quỹ về chị A sẽ duyệt và bù ứng hộ.',
      '- Chỉ chọn operationKind = "actual_fund_expense" khi người dùng nêu rõ chi trực tiếp từ tiền quỹ.',
      '- Nếu người dùng đính kèm ảnh hóa đơn / biên lai / bill chuyển khoản, hãy đọc chính xác tổng tiền thanh toán (VND), tên cửa hàng/NCC, ngày phát sinh và nội dung chi ngắn gọn.',
      'Quy tắc bắt buộc:',
      '1. Chỉ trả về JSON khớp schema. Không tự bịa số tiền nếu không có trong tin nhắn và không có trên ảnh hóa đơn.',
      '2. Quy đổi chính xác tiền Việt sang số nguyên VND (VD: 180k -> 180000, 1tr5 -> 1500000, 350.000đ -> 350000).',
      `3. Ngày hiện tại là ${referenceDateISO}. "hôm nay" = ${referenceDateISO}, "hôm qua" = lùi 1 ngày.`,
      `4. expenseGroup BẮT BUỘC là 1 trong 6 giá trị chính xác: ${COMMON_FUND_EXPENSE_GROUPS.join(', ')}.`,
      `5. beneficiaryUnit BẮT BUỘC là 1 trong 9 giá trị chính xác: ${COMMON_FUND_BENEFICIARY_UNITS.join(', ')}.`,
      '6. Viết description ngắn gọn, rõ ràng (không lặp lại từ "em vừa ứng" hay số tiền).',
      '7. Viết assistantReply thân thiện (1-2 câu tiếng Việt), tóm tắt ngắn phần đã điền sẵn và chỉ hỏi bổ sung nếu thiếu số tiền hoặc nội dung.',
    ].join('\n');

    const userPayload = JSON.stringify({
      userMessage: message,
      actorName: actorName || '',
      referenceDateISO,
      currentFundBalanceVnd: currentFundBalanceVnd ?? null,
      entities: entities.map((e) => ({ id: e.id, code: e.code, shortName: e.shortName })),
      currentDraft: currentDraft ?? null,
      rulesHint: rulesBaseline.draft,
    });

    const hasValidImage =
      typeof imageBase64 === 'string' &&
      imageBase64.trim().length > 20 &&
      typeof imageMimeType === 'string' &&
      ALLOWED_IMAGE_MIMES.has(imageMimeType.trim().toLowerCase());

    const interactionInput = hasValidImage
      ? [
          {
            type: 'image' as const,
            mime_type: imageMimeType!.trim().toLowerCase(),
            data: imageBase64!.trim(),
          },
          {
            type: 'text' as const,
            text: userPayload,
          },
        ]
      : userPayload;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction: systemInstruction,
      input: interactionInput,
      generation_config: {
        thinking_level: 'low',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: COMMON_FUND_CHAT_EXTRACTION_SCHEMA,
      },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      return rulesBaseline;
    }

    const parsed = JSON.parse(rawText) as GeminiCommonFundExtraction;
    const validEntityIds = new Set(entities.map((e) => e.id));
    const merged: CommonFundChatDraft = { ...rulesBaseline.draft };
    const highlights = [...rulesBaseline.extractedHighlights];

    if (
      parsed.operationKind === 'personal_advance_expense' ||
      parsed.operationKind === 'actual_fund_expense' ||
      parsed.operationKind === 'advance_reimbursement' ||
      parsed.operationKind === 'expense_refund' ||
      parsed.operationKind === 'planned_unpaid'
    ) {
      merged.operationKind = parsed.operationKind;
    }
    if (typeof parsed.alreadyPaidByEmployee === 'boolean') {
      merged.alreadyPaidByEmployee = parsed.alreadyPaidByEmployee;
    }
    if (isValidIsoDate(parsed.dateISO)) {
      merged.date = parsed.dateISO.trim();
    }
    if (parsed.entityId && validEntityIds.has(parsed.entityId)) {
      merged.entityId = parsed.entityId;
    }
    if (
      typeof parsed.amountVnd === 'number' &&
      Number.isFinite(parsed.amountVnd) &&
      parsed.amountVnd > 0
    ) {
      merged.amount = Math.round(parsed.amountVnd);
      if (hasValidImage && !rulesBaseline.draft.amount) {
        highlights.push(`Đọc từ ảnh hóa đơn: ${merged.amount.toLocaleString('vi-VN')} ₫`);
      }
    }
    if (typeof parsed.description === 'string' && parsed.description.trim().length >= 3) {
      merged.description = parsed.description.trim().slice(0, 180);
    }
    if (typeof parsed.expenseGroup === 'string') {
      merged.expenseGroup = coerceExpenseGroup(parsed.expenseGroup, merged.expenseGroup);
    }
    if (typeof parsed.beneficiaryUnit === 'string') {
      merged.beneficiaryUnit = coerceBeneficiaryUnit(
        parsed.beneficiaryUnit,
        merged.beneficiaryUnit,
      );
    }
    if (typeof parsed.vendor === 'string' && parsed.vendor.trim().length >= 2) {
      merged.vendor = parsed.vendor.trim().slice(0, 120);
    }
    if (typeof parsed.voucherLink === 'string' && /^https?:\/\//i.test(parsed.voucherLink.trim())) {
      merged.voucherLink = parsed.voucherLink.trim().slice(0, 400);
    }
    if (typeof parsed.originalTxId === 'string' && /^Q-\d{6}$/i.test(parsed.originalTxId.trim())) {
      merged.originalTxId = parsed.originalTxId.trim().toUpperCase();
    }
    if (typeof parsed.note === 'string' && parsed.note.trim()) {
      merged.note = parsed.note.trim().slice(0, 240);
    }
    if (typeof parsed.employeeNameHint === 'string' && parsed.employeeNameHint.trim()) {
      merged.employeeNameHint = parsed.employeeNameHint.trim().slice(0, 80);
    }

    const missingFields: Array<'amount' | 'description'> = [];
    if (!merged.amount || merged.amount <= 0) missingFields.push('amount');
    if (!merged.description.trim()) missingFields.push('description');

    const assistantReply =
      typeof parsed.assistantReply === 'string' && parsed.assistantReply.trim()
        ? parsed.assistantReply.trim()
        : rulesBaseline.assistantReply;

    return {
      draft: merged,
      source: 'gemini_hybrid',
      assistantReply,
      missingFields,
      extractedHighlights: Array.from(new Set(highlights)),
    };
  } catch (err) {
    console.warn(
      '[commonFundChatAi] Fallback to deterministic rules:',
      err instanceof Error ? err.message : err,
    );
    return {
      ...rulesBaseline,
      warning:
        'Kết nối AI tạm gián đoạn; hệ thống đã phân tích tức thì theo bộ quy tắc chuẩn để bạn tiếp tục.',
    };
  }
}
