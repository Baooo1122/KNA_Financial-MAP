import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { computeReportAggregateSnapshot } from './src/domain/reportAggregation.ts';
import { SyncHttpError } from './src/domain/syncReliability.ts';
import type {
  BankAccountRecord,
  ContractRecord,
  ExpenseRecord,
  InvestmentRecord,
  ReceiptAllocationRecord,
  SheetRowValidationIssue,
  TabDataQualityReport,
  TransactionRecord,
  UnpublishedSnapshotNotice,
  WorkspaceConfig,
} from './src/domain/types.ts';
import type { CfoSourceFileKey } from './src/domain/cfoExtensions.ts';
import { fetchCfoExtensionsFromGoogleSheets } from './src/lib/cfoSheetsParser.ts';
import { fetchNineTabFinancialOverviewReadOnly } from './src/lib/financialOverviewSheetsReader.ts';
import {
  getServerSyncCapabilities,
  mintServerServiceAccountAccessToken,
  runServerSyncPreparation,
  verifySchedulerSecret,
} from './src/server/syncOrchestrator.ts';
import type { QuickEntryDraft, QuickEntryMode } from './src/domain/quickEntryParser.ts';
import { parseQuickEntryWithGeminiHybrid } from './src/server/quickEntryAi.ts';
import {
  generateExecutiveReportNarrative,
  type ExecutiveNarrativeInput,
} from './src/server/executiveReportAi.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApiApp() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.use((_req: Request, res: Response, next: NextFunction) => {
    const requestId = crypto.randomUUID().slice(0, 12);
    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      requestId: res.locals.requestId,
      service: 'kna-finance-hub',
    });
  });

  /**
   * Trả về trạng thái sẵn sàng thực tế của đầu mối đồng bộ máy chủ (không lộ bí mật, không mô phỏng thành công).
   */
  app.get('/api/sync/capabilities', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      requestId: res.locals.requestId,
      capabilities: getServerSyncCapabilities(),
    });
  });

  /**
   * Đầu mối đồng bộ Google Sheet duy nhất phía máy chủ:
   * Xác thực URL nguồn Google Sheets, khóa chống chạy trùng single-flight, đọc đủ 5 tab có retry/backoff,
   * kiểm định cấu trúc/dữ liệu nghiêm ngặt, tính diff và dự tính snapshot KPI tổng hợp.
   */
  app.post('/api/sync/prepare', async (req: Request, res: Response) => {
    try {
      const authHeader = req.header('authorization') || '';
      const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : undefined;

      const body = req.body as {
        sheetUrl?: string;
        actorEmail?: string;
        syncBatchId?: string;
        targetVersion?: number;
        workspace?: WorkspaceConfig;
        referenceDateISO?: string;
        existingContracts?: ContractRecord[];
        existingExpenses?: ExpenseRecord[];
        existingTransactions?: TransactionRecord[];
        existingReceiptAllocations?: ReceiptAllocationRecord[];
        existingInvestments?: InvestmentRecord[];
        existingBankAccounts?: BankAccountRecord[];
        allBeforeFirestoreComplete?: boolean;
        incompleteFirestoreLabels?: string[];
      };

      if (
        !body ||
        typeof body.sheetUrl !== 'string' ||
        typeof body.syncBatchId !== 'string' ||
        !/^[a-zA-Z0-9_-]{4,128}$/.test(body.syncBatchId) ||
        typeof body.targetVersion !== 'number' ||
        !Number.isInteger(body.targetVersion) ||
        body.targetVersion < 1 ||
        !body.workspace ||
        !Array.isArray(body.workspace.entities) ||
        typeof body.referenceDateISO !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(body.referenceDateISO) ||
        !Array.isArray(body.existingContracts) ||
        !Array.isArray(body.existingExpenses) ||
        !Array.isArray(body.existingTransactions) ||
        !Array.isArray(body.existingReceiptAllocations) ||
        !Array.isArray(body.existingInvestments) ||
        !Array.isArray(body.existingBankAccounts)
      ) {
        res.status(400).json({
          ok: false,
          requestId: res.locals.requestId,
          code: 'INVALID_SYNC_PAYLOAD',
          stage: 'validate_structure',
          error: 'Dữ liệu đầu vào yêu cầu đồng bộ máy chủ không hợp lệ.',
        });
        return;
      }

      const actorEmail =
        typeof body.actorEmail === 'string' && body.actorEmail.trim()
          ? body.actorEmail.trim().slice(0, 180)
          : 'authenticated-user';

      const prepared = await runServerSyncPreparation({
        sheetUrl: body.sheetUrl,
        userBearerToken: bearerToken,
        actorEmail,
        syncBatchId: body.syncBatchId,
        targetVersion: body.targetVersion,
        workspace: body.workspace,
        referenceDateISO: body.referenceDateISO,
        existingContracts: body.existingContracts,
        existingExpenses: body.existingExpenses,
        existingTransactions: body.existingTransactions,
        existingReceiptAllocations: body.existingReceiptAllocations,
        existingInvestments: body.existingInvestments,
        existingBankAccounts: body.existingBankAccounts,
        allBeforeFirestoreComplete: Boolean(body.allBeforeFirestoreComplete),
        incompleteFirestoreLabels: Array.isArray(body.incompleteFirestoreLabels)
          ? body.incompleteFirestoreLabels.slice(0, 10)
          : undefined,
      });

      res.json({
        ok: true,
        requestId: res.locals.requestId,
        prepared,
      });
    } catch (err) {
      if (err instanceof SyncHttpError) {
        res.status(err.status).json({
          ok: false,
          requestId: res.locals.requestId,
          code: err.code || 'SYNC_ERROR',
          stage: err.stage || 'unknown',
          error: err.message,
        });
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Lỗi máy chủ khi chuẩn bị lô đồng bộ Google Sheet.';
      res.status(500).json({
        ok: false,
        requestId: res.locals.requestId,
        code: 'INTERNAL_SYNC_ERROR',
        stage: 'unknown',
        error: message,
      });
    }
  });

  /**
   * Điểm kích hoạt cho Cloud Scheduler / Cron ngoài (bảo vệ bằng X-Sync-Scheduler-Secret).
   * Không bao giờ mô phỏng thành công khi môi trường chưa cấu hình đủ Service Account & quyền ghi nền.
   */
  app.post('/api/sync/scheduler', (_req: Request, res: Response) => {
    const capabilities = getServerSyncCapabilities();
    const providedSecret = _req.header('x-sync-scheduler-secret');

    if (!capabilities.serverSchedulerConfigured) {
      res.status(501).json({
        ok: false,
        requestId: res.locals.requestId,
        code: 'SERVER_SCHEDULER_NOT_CONFIGURED',
        error:
          'Bộ lập lịch đồng bộ phía máy chủ chưa được cấu hình (thiếu SYNC_SCHEDULER_SECRET hoặc SERVER_SYNC_SPREADSHEET_URL).',
        capabilities,
      });
      return;
    }

    if (!verifySchedulerSecret(providedSecret)) {
      res.status(401).json({
        ok: false,
        requestId: res.locals.requestId,
        code: 'INVALID_SCHEDULER_SECRET',
        error: 'Khóa xác thực X-Sync-Scheduler-Secret không hợp lệ.',
      });
      return;
    }

    if (!capabilities.serverServiceAccountConfigured || !capabilities.firestoreServerWriterConfigured) {
      res.status(501).json({
        ok: false,
        requestId: res.locals.requestId,
        code: 'SERVER_AUTONOMOUS_INTEGRATION_INCOMPLETE',
        error:
          'Môi trường hiện tại thiếu quyền đọc Google Sheets bằng Service Account hoặc quyền ghi Firestore phía máy chủ. Không thực hiện giả lập đồng bộ.',
        capabilities,
      });
      return;
    }

    res.status(501).json({
      ok: false,
      requestId: res.locals.requestId,
      code: 'SERVER_WRITER_ADAPTER_REQUIRED',
      error:
        'Đã nhận tín hiệu Scheduler hợp lệ; cần nối adapter ghi Firestore Admin SDK tại môi trường GCP riêng để chốt lô nền.',
      capabilities,
    });
  });

  /**
   * Tuyến tổng hợp báo cáo tài chính phía máy chủ cho tập dữ liệu lớn:
   * tính toán tập trung KPI toàn tập & từng pháp nhân mà không bị ảnh hưởng bởi phân trang bảng UI.
   */
  app.post('/api/reports/aggregate', (req: Request, res: Response) => {
    try {
      const body = req.body as {
        workspace?: WorkspaceConfig;
        contracts?: ContractRecord[];
        expenses?: ExpenseRecord[];
        bankAccounts?: BankAccountRecord[];
        transactions?: TransactionRecord[];
        receiptAllocations?: ReceiptAllocationRecord[];
        investments?: InvestmentRecord[];
        referenceDateISO?: string;
        syncVersion?: number;
        sourceSpreadsheetTitle?: string;
        tabReports?: TabDataQualityReport[];
        validationIssues?: SheetRowValidationIssue[];
        unpublishedSync?: UnpublishedSnapshotNotice;
      };

      if (
        !body ||
        !body.workspace ||
        !Array.isArray(body.workspace.entities) ||
        !Array.isArray(body.contracts) ||
        !Array.isArray(body.expenses) ||
        !Array.isArray(body.bankAccounts) ||
        !Array.isArray(body.transactions) ||
        !Array.isArray(body.receiptAllocations) ||
        !Array.isArray(body.investments) ||
        typeof body.referenceDateISO !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(body.referenceDateISO)
      ) {
        res.status(400).json({
          ok: false,
          requestId: res.locals.requestId,
          error: 'Dữ liệu đầu vào tổng hợp báo cáo không hợp lệ.',
        });
        return;
      }

      const aggregate = computeReportAggregateSnapshot({
        workspace: body.workspace,
        contracts: body.contracts,
        expenses: body.expenses,
        bankAccounts: body.bankAccounts,
        transactions: body.transactions,
        receiptAllocations: body.receiptAllocations,
        investments: body.investments,
        referenceDateISO: body.referenceDateISO,
        syncVersion: typeof body.syncVersion === 'number' && Number.isFinite(body.syncVersion) ? body.syncVersion : 0,
        computedBy: 'backend_api',
        sourceSpreadsheetTitle:
          typeof body.sourceSpreadsheetTitle === 'string'
            ? body.sourceSpreadsheetTitle
            : undefined,
        tabReports: Array.isArray(body.tabReports) ? body.tabReports : undefined,
        validationIssues: Array.isArray(body.validationIssues)
          ? body.validationIssues.slice(0, 200)
          : undefined,
        unpublishedSync:
          body.unpublishedSync && typeof body.unpublishedSync === 'object'
            ? body.unpublishedSync
            : undefined,
      });

      res.json({
        ok: true,
        requestId: res.locals.requestId,
        aggregate,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Lỗi máy chủ khi tổng hợp báo cáo tài chính.';
      res.status(500).json({
        ok: false,
        requestId: res.locals.requestId,
        error: message,
      });
    }
  });

  /**
   * Đọc mở rộng 11 sheet chức năng mới từ 1 hoặc 3 file Google Sheets đã cấu hình
   * (File Quỹ chi chung, File Kế toán, File Hợp đồng).
   */
  app.post('/api/sync/cfo-extensions', async (req: Request, res: Response) => {
    try {
      const authHeader = req.header('authorization') || '';
      const userBearerToken = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : '';

      const body = req.body as {
        sourceUrls?: Array<{ url?: string; sourceHint?: CfoSourceFileKey }>;
        workspace?: WorkspaceConfig;
      };

      if (!body || !body.workspace || !Array.isArray(body.workspace.entities)) {
        res.status(400).json({
          ok: false,
          requestId: res.locals.requestId,
          error: 'Thiếu thông tin workspace hoặc danh mục pháp nhân.',
        });
        return;
      }

      let accessToken = userBearerToken;
      if (!accessToken) {
        const saToken = await mintServerServiceAccountAccessToken();
        accessToken = saToken || '';
      }
      if (!accessToken) {
        res.status(401).json({
          ok: false,
          requestId: res.locals.requestId,
          error: 'Chưa có Google Access Token hợp lệ để đọc các tab mở rộng.',
        });
        return;
      }

      const sourceUrls = Array.isArray(body.sourceUrls) ? body.sourceUrls.slice(0, 6) : [];
      const result = await fetchCfoExtensionsFromGoogleSheets({
        sourceUrls,
        accessToken,
        entities: body.workspace.entities,
      });

      res.json({
        ok: true,
        requestId: res.locals.requestId,
        bundle: result.bundle,
        warnings: result.warnings,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Lỗi máy chủ khi đọc các tab mở rộng CFO.';
      res.status(500).json({
        ok: false,
        requestId: res.locals.requestId,
        error: message,
      });
    }
  });

  /**
   * Đọc CHỈ-ĐỌC (READ-ONLY) 9 tab từ 3 file Google Sheets nâng cấp
   * (KNA_hop_dong, KNA_Ke_toan, KNA_Quy_chi_chung) bằng UNFORMATTED_VALUE + SERIAL_NUMBER.
   * TUYỆT ĐỐI không ghi ngược, không thêm cột ID, không sửa công thức Google Sheets nguồn.
   */
  app.post('/api/financial-overview/read-sources', async (req: Request, res: Response) => {
    try {
      const authHeader = req.header('authorization') || '';
      const userBearerToken = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : '';

      const body = req.body as {
        sources?: {
          contractsFileUrl?: string;
          accountingFileUrl?: string;
          sharedFundFileUrl?: string;
        };
        workspace?: WorkspaceConfig;
      };

      if (!body || !body.workspace || !Array.isArray(body.workspace.entities)) {
        res.status(400).json({
          ok: false,
          requestId: res.locals.requestId,
          error: 'Thiếu thông tin workspace hoặc danh mục pháp nhân KNA.',
        });
        return;
      }

      let accessToken = userBearerToken;
      if (!accessToken) {
        const saToken = await mintServerServiceAccountAccessToken();
        accessToken = saToken || '';
      }
      if (!accessToken) {
        res.status(401).json({
          ok: false,
          requestId: res.locals.requestId,
          error: 'Chưa có Google Access Token hợp lệ để đọc 3 file Google Sheets nguồn.',
        });
        return;
      }

      const bundle = await fetchNineTabFinancialOverviewReadOnly({
        sources: {
          contractsFileUrl: body.sources?.contractsFileUrl ?? body.workspace.driveLinks?.department?.url,
          accountingFileUrl: body.sources?.accountingFileUrl ?? body.workspace.driveLinks?.accounting?.url,
          sharedFundFileUrl: body.sources?.sharedFundFileUrl ?? body.workspace.driveLinks?.shared_fund?.url,
        },
        accessToken,
        entities: body.workspace.entities,
      });

      res.json({
        ok: true,
        requestId: res.locals.requestId,
        bundle,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Lỗi máy chủ khi đọc dữ liệu tài chính tổng quan từ 3 file nguồn.';
      res.status(500).json({
        ok: false,
        requestId: res.locals.requestId,
        error: message,
      });
    }
  });

  /**
   * Phân tích tin nhắn chat nhập liệu nhanh (Chi phí thường xuyên & Đầu tư tiền nhàn rỗi)
   * kết hợp bộ đọc cú pháp viết tắt và AI Gemini phía máy chủ.
   */
  app.post('/api/quick-entry/parse', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        message?: string;
        currentDraft?: QuickEntryDraft | null;
        preferredMode?: QuickEntryMode;
        entities?: WorkspaceConfig['entities'];
        referenceDateISO?: string;
        recentVendors?: string[];
        recentCategories?: string[];
      };

      if (
        !body ||
        typeof body.message !== 'string' ||
        !body.message.trim() ||
        body.message.trim().length > 1000 ||
        !Array.isArray(body.entities) ||
        typeof body.referenceDateISO !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(body.referenceDateISO)
      ) {
        res.status(400).json({
          ok: false,
          requestId: res.locals.requestId,
          error: 'Tin nhắn hoặc ngữ cảnh phân tích nhập liệu nhanh không hợp lệ.',
        });
        return;
      }

      const preferredMode: QuickEntryMode =
        body.preferredMode === 'investment' ? 'investment' : 'expense';

      const result = await parseQuickEntryWithGeminiHybrid({
        message: body.message.trim(),
        currentDraft: body.currentDraft ?? null,
        preferredMode,
        entities: body.entities,
        referenceDateISO: body.referenceDateISO,
        recentVendors: Array.isArray(body.recentVendors) ? body.recentVendors.slice(0, 20) : [],
        recentCategories: Array.isArray(body.recentCategories)
          ? body.recentCategories.slice(0, 20)
          : [],
      });

      res.json({
        ok: true,
        requestId: res.locals.requestId,
        result,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Lỗi máy chủ khi phân tích tin nhắn nhập liệu.';
      res.status(500).json({
        ok: false,
        requestId: res.locals.requestId,
        error: message,
      });
    }
  });

  /**
   * Tổng hợp lời bình điều hành cho Ban lãnh đạo dựa strictly trên số liệu đã tính toán của Báo cáo quản trị.
   */
  app.post('/api/reports/executive-narrative', async (req: Request, res: Response) => {
    try {
      const body = req.body as Partial<ExecutiveNarrativeInput> | undefined;
      if (
        !body ||
        typeof body.periodLabel !== 'string' ||
        typeof body.scopeLabel !== 'string' ||
        typeof body.deterministicSummary !== 'string'
      ) {
        res.status(400).json({
          ok: false,
          requestId: res.locals.requestId,
          error: 'Thiếu dữ liệu báo cáo quản trị hợp lệ để tổng hợp nhận xét điều hành.',
        });
        return;
      }

      const narrative = await generateExecutiveReportNarrative({
        periodLabel: body.periodLabel.slice(0, 60),
        comparisonLabel: typeof body.comparisonLabel === 'string' ? body.comparisonLabel.slice(0, 60) : '',
        scopeLabel: body.scopeLabel.slice(0, 120),
        periodCloseLabel: typeof body.periodCloseLabel === 'string' ? body.periodCloseLabel.slice(0, 120) : '',
        verificationLabel: typeof body.verificationLabel === 'string' ? body.verificationLabel.slice(0, 120) : '',
        actualInflow: typeof body.actualInflow === 'number' ? body.actualInflow : null,
        actualOutflow: typeof body.actualOutflow === 'number' ? body.actualOutflow : null,
        netCashflow: typeof body.netCashflow === 'number' ? body.netCashflow : null,
        inflowDeltaPct: typeof body.inflowDeltaPct === 'number' ? body.inflowDeltaPct : null,
        outflowDeltaPct: typeof body.outflowDeltaPct === 'number' ? body.outflowDeltaPct : null,
        bookCashBalance: typeof body.bookCashBalance === 'number' ? body.bookCashBalance : null,
        verifiedAvailableCash:
          typeof body.verifiedAvailableCash === 'number' ? body.verifiedAvailableCash : null,
        potentialInvestableCash:
          typeof body.potentialInvestableCash === 'number' ? body.potentialInvestableCash : null,
        idleCashEligible: Boolean(body.idleCashEligible),
        investmentCurrentValue:
          typeof body.investmentCurrentValue === 'number' ? body.investmentCurrentValue : 0,
        investmentWeightedYieldPct:
          typeof body.investmentWeightedYieldPct === 'number' ? body.investmentWeightedYieldPct : null,
        totalExpenseIncurred:
          typeof body.totalExpenseIncurred === 'number' ? body.totalExpenseIncurred : 0,
        totalExpenseActualPaid:
          typeof body.totalExpenseActualPaid === 'number' ? body.totalExpenseActualPaid : 0,
        unplannedExpenseAmount:
          typeof body.unplannedExpenseAmount === 'number' ? body.unplannedExpenseAmount : 0,
        unplannedExpenseCount:
          typeof body.unplannedExpenseCount === 'number' ? body.unplannedExpenseCount : 0,
        arTotalRemaining: typeof body.arTotalRemaining === 'number' ? body.arTotalRemaining : 0,
        arOverdueAmount: typeof body.arOverdueAmount === 'number' ? body.arOverdueAmount : 0,
        apTotalRemaining: typeof body.apTotalRemaining === 'number' ? body.apTotalRemaining : 0,
        topCategories: Array.isArray(body.topCategories) ? body.topCategories.slice(0, 8) : [],
        riskAlerts: Array.isArray(body.riskAlerts) ? body.riskAlerts.slice(0, 8) : [],
        deterministicSummary: body.deterministicSummary.slice(0, 1500),
        deterministicRecommendations: Array.isArray(body.deterministicRecommendations)
          ? body.deterministicRecommendations.slice(0, 8)
          : [],
      });

      res.json({
        ok: true,
        requestId: res.locals.requestId,
        narrative,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Lỗi máy chủ khi tổng hợp nhận xét điều hành.';
      res.status(500).json({
        ok: false,
        requestId: res.locals.requestId,
        error: message,
      });
    }
  });

  return { app };
}

function parseCliServerArgs(argv: string[]): { port: number; host: string } {
  let port = Number(process.env.PORT || 3000);
  let host = process.env.HOST || '0.0.0.0';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if ((arg === '--port' || arg === '-p') && argv[i + 1]) {
      const parsed = Number(argv[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
        port = parsed;
      }
      i += 1;
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
        port = parsed;
      }
    } else if (arg === '--host' && argv[i + 1]) {
      host = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--host=')) {
      host = arg.slice('--host='.length);
    }
  }

  return {
    port: Number.isInteger(port) && port > 0 && port <= 65535 ? port : 3000,
    host: host || '0.0.0.0',
  };
}

async function startServer() {
  const { app } = createApiApp();
  const isProd = process.env.NODE_ENV === 'production';
  const { port, host } = parseCliServerArgs(process.argv.slice(2));

  if (!isProd) {
    // Khởi tạo Vite middleware song song trong nền để cổng 3000 mở tức thời (< 200ms),
    // tránh timeout khi khởi động nguội; các yêu cầu SPA sẽ tự chờ Vite sẵn sàng.
    const viteServerPromise = createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    viteServerPromise.catch((err) => {
      console.error('Failed to initialize Vite middleware:', err);
    });

    app.use((req: Request, res: Response, next: NextFunction) => {
      viteServerPromise
        .then((vite) => {
          vite.middlewares(req, res, next);
        })
        .catch((err) => {
          next(err);
        });
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const server = app.listen(port, host, () => {
    console.log(`KNA Finance Hub running on http://${host}:${port}`);
  });

  server.on('error', (err) => {
    console.error('HTTP server startup error:', err);
    process.exit(1);
  });
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return fs.realpathSync(entry) === fs.realpathSync(__filename);
  } catch {
    return path.resolve(entry) === path.resolve(__filename);
  }
}

if (isExecutedDirectly()) {
  startServer().catch((err) => {
    console.error('Fatal server startup error:', err);
    process.exit(1);
  });
}

