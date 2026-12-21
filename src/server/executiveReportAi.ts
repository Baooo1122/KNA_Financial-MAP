import { GoogleGenAI } from '@google/genai';

export interface ExecutiveNarrativeInput {
  periodLabel: string;
  comparisonLabel: string;
  scopeLabel: string;
  periodCloseLabel: string;
  verificationLabel: string;
  actualInflow: number | null;
  actualOutflow: number | null;
  netCashflow: number | null;
  inflowDeltaPct: number | null;
  outflowDeltaPct: number | null;
  bookCashBalance: number | null;
  verifiedAvailableCash: number | null;
  potentialInvestableCash: number | null;
  idleCashEligible: boolean;
  investmentCurrentValue: number;
  investmentWeightedYieldPct: number | null;
  totalExpenseIncurred: number;
  totalExpenseActualPaid: number;
  unplannedExpenseAmount: number;
  unplannedExpenseCount: number;
  arTotalRemaining: number;
  arOverdueAmount: number;
  apTotalRemaining: number;
  topCategories: Array<{
    category: string;
    incurredAmount: number;
    sharePct: number;
    varianceAmount: number;
  }>;
  riskAlerts: string[];
  deterministicSummary: string;
  deterministicRecommendations: string[];
}

export interface ExecutiveNarrativeResponse {
  source: 'gemini' | 'deterministic';
  executiveSummary: string;
  keyTakeaways: string[];
  priorityActions: string[];
}

const NARRATIVE_SCHEMA = {
  type: 'object',
  properties: {
    executiveSummary: { type: 'string' },
    keyTakeaways: {
      type: 'array',
      items: { type: 'string' },
    },
    priorityActions: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: ['executiveSummary', 'keyTakeaways', 'priorityActions'],
};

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

export async function generateExecutiveReportNarrative(
  input: ExecutiveNarrativeInput,
): Promise<ExecutiveNarrativeResponse> {
  const fallback: ExecutiveNarrativeResponse = {
    source: 'deterministic',
    executiveSummary: input.deterministicSummary,
    keyTakeaways: input.riskAlerts.slice(0, 4),
    priorityActions: input.deterministicRecommendations.slice(0, 4),
  };

  const ai = getGeminiClient();
  if (!ai) {
    return fallback;
  }

  try {
    const systemInstruction = [
      'Bạn là Giám đốc Tài chính (CFO) cấp cao của tập đoàn KNA Group & K Capital.',
      'Nhiệm vụ: Viết bản tóm lược điều hành ngắn gọn, sắc bén bằng tiếng Việt để trình Tổng Giám đốc (CEO) dựa trên đúng số liệu quản trị đã tính toán trong JSON đầu vào.',
      'QUY TẮC BẮT BUỘC:',
      '1. TUYỆT ĐỐI chỉ trích dẫn chính xác các con số có trong JSON đầu vào (có thể quy đổi gọn tỷ/triệu VNĐ chính xác). Không bao giờ tự bịa số liệu, không suy diễn số chưa có.',
      '2. Nếu trường số liệu là null (ví dụ verifiedAvailableCash hoặc potentialInvestableCash), phải nêu rõ là "Chưa đủ dữ liệu" do chưa hoàn tất đối chiếu sao kê.',
      '3. Nếu idleCashEligible = false, không được khuyến nghị giải ngân đầu tư ngay mà phải nhấn mạnh yêu cầu hoàn tất xác minh sao kê trước.',
      '4. Văn phong chuyên nghiệp, khách quan, súc tích cho lãnh đạo cấp cao: executiveSummary gồm 3-4 câu; keyTakeaways gồm 3-4 ý chính; priorityActions gồm 2-4 hành động ưu tiên cụ thể.',
    ].join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction: systemInstruction,
      input: JSON.stringify(input),
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: NARRATIVE_SCHEMA,
      },
    });

    const outputs =
      (interaction as { outputs?: Array<{ type?: string; text?: string }> }).outputs ?? [];
    const textOutput = outputs.find((o) => o.type === 'text' && typeof o.text === 'string')?.text;
    if (!textOutput) return fallback;

    const parsed = JSON.parse(textOutput) as Partial<ExecutiveNarrativeResponse>;
    if (typeof parsed.executiveSummary !== 'string' || !parsed.executiveSummary.trim()) {
      return fallback;
    }

    return {
      source: 'gemini',
      executiveSummary: parsed.executiveSummary.trim(),
      keyTakeaways: Array.isArray(parsed.keyTakeaways)
        ? parsed.keyTakeaways
            .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            .slice(0, 5)
        : fallback.keyTakeaways,
      priorityActions: Array.isArray(parsed.priorityActions)
        ? parsed.priorityActions
            .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            .slice(0, 5)
        : fallback.priorityActions,
    };
  } catch (err) {
    console.warn(
      '[executiveReportAi] Fallback to deterministic summary:',
      err instanceof Error ? err.message : err,
    );
    return fallback;
  }
}
