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
  ApprovedReceivableReduction,
  BankAccountRecord,
  ContractRecord,
  ExpenseRecord,
  InvestmentRecord,
  ReceiptAllocationRecord,
  ReconciliationAllocationOverride,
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
import type { CommonFundChatDraft } from './src/domain/commonFundChat.ts';
import { parseCommonFundChatWithGeminiHybrid } from './src/server/commonFundChatAi.ts';
import {
  generateExecutiveReportNarrative,
  type ExecutiveNarrativeInput,
} from './src/server/executiveReportAi.ts';
import {
  authorizeProjectActionServer,
  buildServerScopedContractsForMember,
  filterNineTabBundleByMemberScope,
  generateServerInvitationToken,
  hasServerFinancialReadAccess,
  releaseApprovalDecisionLock,
  tryAcquireApprovalDecisionLock,
  verifyFirebaseIdToken,
  type ProjectServerAction,
} from './src/server/authMiddleware.ts';
import {
  executeClosingPriceSheetWrite,
  executeCommonFundSheetWrite,
  executeInvestmentAccountSheetWrite,
  executeInvestmentSheetWrite,
  executeStockTransactionSheetWrite,
  executeTermDepositSheetWrite,
  getSheetWriteStatusByIdempotencyKey,
  type CommonFundSheetWritePayload,
  type InvestmentSheetWritePayload,
} from './src/server/sheetsWriteService.ts';
import type {
  InvestmentAccountSheetPayload,
  StockClosingPriceSheetPayload,
  StockTransactionSheetPayload,
  TermDepositSheetPayload,
} from './src/domain/investmentSheetsSchema.ts';
import type {
  ProjectMembership,
  ProjectRecord,
  ProjectTask,
  ProjectTaskStatus,
} from './src/domain/projectManagement.ts';
import {
  DEFAULT_INVITATION_TTL_HOURS,
  evaluateEffectivePermissions,
  hashInvitationToken,
  processApprovalDecision,
  PRODUCTION_DOMAIN_URL,
  reviseApprovalRequestContent,
  validateAccessRequestSubmission,
  validateInvitationAcceptance,
  validateMemberGovernanceAction,
  type AccessRequestRecord,
  type ApprovalPolicyRecord,
  type ApprovalRequestRecord,
  type IamModuleId,
  type IamRoleId,
  type MemberInvitationRecord,
  type WorkspaceMemberRecord,
} from './src/domain/iamV22.ts';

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
        reconciliationOverrides?: ReconciliationAllocationOverride[];
        approvedReductions?: ApprovedReceivableReduction[];
        memberScope?: WorkspaceMemberRecord | null;
      };

      if (body?.memberScope && !hasServerFinancialReadAccess(body.memberScope)) {
        res.status(403).json({
          ok: false,
          requestId: res.locals.requestId,
          code: 'FORBIDDEN_FINANCIAL_AGGREGATE',
          error: 'Tài khoản không có quyền truy cập tổng hợp số liệu tài chính (P04-only hoặc đã bị thu hồi quyền).',
        });
        return;
      }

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
        reconciliationOverrides: Array.isArray(body.reconciliationOverrides)
          ? body.reconciliationOverrides
          : undefined,
        approvedReductions: Array.isArray(body.approvedReductions)
          ? body.approvedReductions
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
      const firebaseIdToken = (req.header('x-firebase-id-token') || '').trim();
      if (firebaseIdToken) {
        try {
          await verifyFirebaseIdToken(firebaseIdToken);
        } catch (authErr) {
          res.status(401).json({
            ok: false,
            requestId: res.locals.requestId,
            error:
              authErr instanceof Error
                ? authErr.message
                : 'Firebase ID Token không hợp lệ hoặc đã hết hạn.',
          });
          return;
        }
      }

      const body = req.body as {
        sources?: {
          contractsFileUrl?: string;
          accountingFileUrl?: string;
          sharedFundFileUrl?: string;
        };
        workspace?: WorkspaceConfig;
        memberScope?: WorkspaceMemberRecord | null;
      };

      if (!body || !body.workspace || !Array.isArray(body.workspace.entities)) {
        res.status(400).json({
          ok: false,
          requestId: res.locals.requestId,
          error: 'Thiếu thông tin workspace hoặc danh mục pháp nhân KNA.',
        });
        return;
      }

      if (body.memberScope) {
        if (body.memberScope.status !== 'ACTIVE') {
          res.status(403).json({
            ok: false,
            requestId: res.locals.requestId,
            error: 'Tài khoản không ở trạng thái hoạt động nên không có quyền truy cập nguồn dữ liệu tài chính.',
          });
          return;
        }
        const eff = evaluateEffectivePermissions(body.memberScope);
        if (!eff.isActive) {
          res.status(403).json({
            ok: false,
            requestId: res.locals.requestId,
            error: 'Phạm vi quyền truy cập đã hết hạn hoặc bị vô hiệu hóa.',
          });
          return;
        }
        if (!hasServerFinancialReadAccess(body.memberScope)) {
          res.status(403).json({
            ok: false,
            requestId: res.locals.requestId,
            code: 'FORBIDDEN_FINANCIAL_SOURCES',
            error: 'Tài khoản chỉ thuộc phạm vi dự án (P04) không có quyền tải nguồn dữ liệu tài chính Google Sheets.',
          });
          return;
        }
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

      const rawBundle = await fetchNineTabFinancialOverviewReadOnly({
        sources: {
          contractsFileUrl: body.sources?.contractsFileUrl ?? body.workspace.driveLinks?.department?.url,
          accountingFileUrl: body.sources?.accountingFileUrl ?? body.workspace.driveLinks?.accounting?.url,
          sharedFundFileUrl: body.sources?.sharedFundFileUrl ?? body.workspace.driveLinks?.shared_fund?.url,
        },
        accessToken,
        entities: body.workspace.entities,
      });

      const bundle = body.memberScope
        ? filterNineTabBundleByMemberScope(rawBundle, body.memberScope)
        : rawBundle;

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

  // ============================================================================
  // KNA FINANCE HUB V2.2 — SERVER-SIDE IAM, INVITATION & APPROVAL ENDPOINTS
  // ============================================================================

  /**
   * Xác thực phiên Firebase ID Token ở phía server (RS256 + email_verified).
   * KHÔNG tin cậy localStorage hay claim chưa ký từ client.
   */
  app.post('/api/iam/session-verify', async (req: Request, res: Response) => {
    try {
      const authHeader = req.header('authorization') || '';
      const idToken = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : (req.header('x-firebase-id-token') || '').trim();
      if (!idToken) {
        res.status(401).json({
          ok: false,
          requestId: res.locals.requestId,
          error: 'Thiếu Firebase ID Token trong header Authorization.',
        });
        return;
      }
      const verified = await verifyFirebaseIdToken(idToken);
      res.json({
        ok: true,
        requestId: res.locals.requestId,
        caller: verified,
      });
    } catch (err) {
      res.status(401).json({
        ok: false,
        requestId: res.locals.requestId,
        error: err instanceof Error ? err.message : 'Xác thực Firebase ID Token thất bại.',
      });
    }
  });

  /**
   * Tạo invitation token một lần bảo mật phía server (chỉ trả tokenHash để lưu DB + đường dẫn sao chép).
   * Không bao giờ báo "đã gửi email" khi chưa có dịch vụ SMTP/Email thực tế.
   */
  app.post('/api/iam/invitations/create', (req: Request, res: Response) => {
    try {
      const body = req.body as {
        actor?: WorkspaceMemberRecord;
        allMembers?: WorkspaceMemberRecord[];
        email?: string;
        fullName?: string;
        title?: string;
        department?: string;
        roles?: IamRoleId[];
        entityScopes?: string[];
        allEntitiesAllowed?: boolean;
        allowedModules?: IamModuleId[];
        canExportData?: boolean;
        ttlHours?: number;
        accessExpiresAt?: string | null;
        notes?: string;
        originUrl?: string;
      };

      if (
        !body?.actor ||
        !Array.isArray(body.allMembers) ||
        !body.email ||
        !body.fullName ||
        !Array.isArray(body.roles) ||
        body.roles.length === 0
      ) {
        res.status(400).json({
          ok: false,
          requestId: res.locals.requestId,
          error: 'Thiếu thông tin bắt buộc để tạo lời mời thành viên.',
        });
        return;
      }

      const guard = validateMemberGovernanceAction({
        actor: body.actor,
        target: null,
        action: 'invite',
        nextRoles: body.roles,
        allMembers: body.allMembers,
      });
      if (!guard.ok) {
        res.status(403).json({
          ok: false,
          requestId: res.locals.requestId,
          code: guard.code,
          error: guard.message,
        });
        return;
      }

      const rawToken = generateServerInvitationToken();
      const tokenHash = hashInvitationToken(rawToken);
      const ttlHours =
        typeof body.ttlHours === 'number' && body.ttlHours >= 1 && body.ttlHours <= 720
          ? Math.round(body.ttlHours)
          : DEFAULT_INVITATION_TTL_HOURS;
      const now = new Date();
      const expiresAt = new Date(now.getTime() + ttlHours * 3600 * 1000).toISOString();
      const baseOrigin =
        typeof body.originUrl === 'string' && /^https?:\/\//i.test(body.originUrl)
          ? body.originUrl.replace(/\/+$/, '')
          : PRODUCTION_DOMAIN_URL;

      const invitation: MemberInvitationRecord = {
        id: `inv_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        workspaceId: body.actor.workspaceId || 'kna-main',
        email: body.email.trim().toLowerCase(),
        fullName: body.fullName.trim().slice(0, 120),
        title: body.title?.trim().slice(0, 100),
        department: body.department?.trim().slice(0, 100),
        roles: body.roles,
        entityScopes: Array.isArray(body.entityScopes) ? body.entityScopes.slice(0, 20) : [],
        allEntitiesAllowed: Boolean(body.allEntitiesAllowed),
        allowedModules: Array.isArray(body.allowedModules) ? body.allowedModules.slice(0, 20) : [],
        canExportData: Boolean(body.canExportData),
        accessExpiresAt: body.accessExpiresAt ?? null,
        notes: body.notes?.trim().slice(0, 500),
        tokenHash,
        ttlHours,
        expiresAt,
        status: 'pending',
        emailDeliveryStatus: 'not_configured_copy_link',
        invitedByUid: body.actor.uid,
        invitedByEmail: body.actor.email,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      };

      res.json({
        ok: true,
        requestId: res.locals.requestId,
        invitation,
        inviteLink: `${baseOrigin}/?invite=${encodeURIComponent(rawToken)}&inviteId=${encodeURIComponent(invitation.id)}`,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        requestId: res.locals.requestId,
        error: err instanceof Error ? err.message : 'Lỗi máy chủ khi khởi tạo lời mời.',
      });
    }
  });

  /**
   * Kiểm định điều kiện chấp nhận lời mời một lần (email đã xác minh, đúng hash, chưa hết hạn, chưa sử dụng).
   */
  app.post('/api/iam/invitations/verify', (req: Request, res: Response) => {
    const body = req.body as {
      invitation?: MemberInvitationRecord;
      rawToken?: string;
      callerUid?: string;
      callerEmail?: string;
      emailVerified?: boolean;
    };
    if (!body?.invitation || !body.rawToken || !body.callerUid || !body.callerEmail) {
      res.status(400).json({
        ok: false,
        requestId: res.locals.requestId,
        error: 'Thiếu dữ liệu kiểm tra lời mời.',
      });
      return;
    }
    const result = validateInvitationAcceptance({
      invitation: body.invitation,
      rawToken: body.rawToken,
      callerUid: body.callerUid,
      callerEmail: body.callerEmail,
      emailVerified: Boolean(body.emailVerified),
    });
    if (!result.ok) {
      res.status(403).json({
        ok: false,
        requestId: res.locals.requestId,
        code: result.code,
        error: result.message,
      });
      return;
    }
    res.json({ ok: true, requestId: res.locals.requestId });
  });

  /**
   * Kiểm định yêu cầu xin truy cập từ người dùng mới (chặn tự chọn Root/Admin, chống trùng & chống spam).
   */
  app.post('/api/iam/access-requests/validate', (req: Request, res: Response) => {
    const body = req.body as {
      requesterUid?: string;
      verifiedEmail?: string;
      emailVerified?: boolean;
      fullName?: string;
      department?: string;
      title?: string;
      requestedRole?: IamRoleId;
      reason?: string;
      existingRequests?: AccessRequestRecord[];
    };
    if (!body?.requesterUid || !body.verifiedEmail || !body.requestedRole) {
      res.status(400).json({
        ok: false,
        requestId: res.locals.requestId,
        error: 'Thiếu thông tin yêu cầu truy cập.',
      });
      return;
    }
    const result = validateAccessRequestSubmission({
      requesterUid: body.requesterUid,
      verifiedEmail: body.verifiedEmail,
      emailVerified: Boolean(body.emailVerified),
      fullName: body.fullName || '',
      department: body.department || '',
      title: body.title || '',
      requestedRole: body.requestedRole,
      reason: body.reason || '',
      existingRequests: Array.isArray(body.existingRequests) ? body.existingRequests : [],
    });
    if (!result.ok) {
      res.status(400).json({
        ok: false,
        requestId: res.locals.requestId,
        code: result.code,
        error: result.message,
      });
      return;
    }
    res.json({ ok: true, requestId: res.locals.requestId });
  });

  /**
   * Phê duyệt / Từ chối / Yêu cầu bổ sung có khóa chống xung đột đồng thời phía server.
   */
  app.post('/api/iam/approvals/decide', (req: Request, res: Response) => {
    const body = req.body as {
      request?: ApprovalRequestRecord;
      actor?: WorkspaceMemberRecord;
      action?: 'APPROVE' | 'REJECT' | 'REQUEST_MORE_INFO' | 'CANCEL';
      reason?: string;
      expectedDecisionVersion?: number;
      policies?: ApprovalPolicyRecord[];
    };
    if (
      !body?.request ||
      !body.actor ||
      !body.action ||
      typeof body.expectedDecisionVersion !== 'number' ||
      !Array.isArray(body.policies)
    ) {
      res.status(400).json({
        ok: false,
        requestId: res.locals.requestId,
        error: 'Thiếu tham số xử lý quyết định phê duyệt.',
      });
      return;
    }

    const locked = tryAcquireApprovalDecisionLock(body.request.id, body.expectedDecisionVersion);
    if (!locked) {
      res.status(409).json({
        ok: false,
        requestId: res.locals.requestId,
        code: 'CONFLICT_ALREADY_DECIDED',
        error: 'Đang có thao tác phê duyệt đồng thời trên cùng đề xuất này. Vui lòng tải lại.',
      });
      return;
    }

    try {
      const outcome = processApprovalDecision({
        request: body.request,
        actor: body.actor,
        action: body.action,
        reason: body.reason,
        expectedDecisionVersion: body.expectedDecisionVersion,
        policies: body.policies,
      });
      if (!outcome.ok) {
        const statusCode =
          outcome.code === 'CONFLICT_ALREADY_DECIDED'
            ? 409
            : outcome.code === 'REASON_REQUIRED'
              ? 400
              : 403;
        res.status(statusCode).json({
          ok: false,
          requestId: res.locals.requestId,
          code: outcome.code,
          error: outcome.message,
        });
        return;
      }
      res.json({
        ...outcome,
        requestId: res.locals.requestId,
      });
    } finally {
      releaseApprovalDecisionLock(body.request.id, body.expectedDecisionVersion);
    }
  });

  app.post('/api/iam/approvals/revise', (req: Request, res: Response) => {
    const body = req.body as {
      request?: ApprovalRequestRecord;
      actorUid?: string;
      nextTitle?: string;
      nextContent?: string;
      nextAmount?: number | null;
      nextReason?: string;
      policies?: ApprovalPolicyRecord[];
    };
    if (!body?.request || !body.actorUid || !Array.isArray(body.policies)) {
      res.status(400).json({
        ok: false,
        requestId: res.locals.requestId,
        error: 'Thiếu tham số chỉnh sửa đề xuất.',
      });
      return;
    }
    const outcome = reviseApprovalRequestContent({
      request: body.request,
      actorUid: body.actorUid,
      nextTitle: body.nextTitle,
      nextContent: body.nextContent,
      nextAmount: body.nextAmount,
      nextReason: body.nextReason,
      policies: body.policies,
    });
    if (!outcome.ok) {
      res.status(403).json({
        ok: false,
        requestId: res.locals.requestId,
        code: outcome.code,
        error: outcome.message,
      });
      return;
    }
    res.json({ ok: true, requestId: res.locals.requestId, updatedRequest: outcome.updatedRequest });
  });

  // ============================================================================
  // PROJECT MANAGEMENT & FINANCIAL DATA REDACTION SERVER ENDPOINTS
  // ============================================================================

  /**
   * Lọc danh mục hợp đồng theo quyền và cắt bỏ toàn bộ trường tiền tệ ngay tại máy chủ
   * trước khi trả payload về cho Project Assignee hoặc Lead chưa được cấp cờ xem số tiền.
   */
  app.post('/api/projects/scoped-contracts', (req: Request, res: Response) => {
    const body = req.body as {
      contracts?: ContractRecord[];
      member?: WorkspaceMemberRecord | null;
      projects?: ProjectRecord[];
      memberships?: ProjectMembership[];
    };
    if (
      !body ||
      !Array.isArray(body.contracts) ||
      !Array.isArray(body.projects) ||
      !Array.isArray(body.memberships)
    ) {
      res.status(400).json({
        ok: false,
        requestId: res.locals.requestId,
        error: 'Thiếu dữ liệu danh mục hợp đồng hoặc phạm vi thành viên.',
      });
      return;
    }

    const scoped = buildServerScopedContractsForMember({
      contracts: body.contracts,
      member: body.member,
      projects: body.projects,
      memberships: body.memberships,
    });
    res.json({
      ok: true,
      requestId: res.locals.requestId,
      contracts: scoped,
    });
  });

  /**
   * Kiểm định quyền phía máy chủ cho thao tác giao việc, chuyển trạng thái (chống tự duyệt COMPLETED),
   * cập nhật ngày dự kiến thu và phân quyền dự án.
   */
  app.post('/api/projects/authorize-action', (req: Request, res: Response) => {
    const body = req.body as {
      action?: ProjectServerAction;
      actor?: WorkspaceMemberRecord | null;
      project?: ProjectRecord | null;
      memberships?: ProjectMembership[];
      task?: ProjectTask | null;
      nextTaskStatus?: ProjectTaskStatus;
    };
    if (!body?.action || !Array.isArray(body.memberships)) {
      res.status(400).json({
        ok: false,
        requestId: res.locals.requestId,
        error: 'Thiếu tham số kiểm định quyền dự án.',
      });
      return;
    }
    const result = authorizeProjectActionServer({
      action: body.action,
      actor: body.actor,
      project: body.project,
      memberships: body.memberships,
      task: body.task,
      nextTaskStatus: body.nextTaskStatus,
    });
    if (!result.ok) {
      res.status(403).json({
        ok: false,
        requestId: res.locals.requestId,
        code: result.code,
        error: result.message,
      });
      return;
    }
    res.json({ ok: true, requestId: res.locals.requestId });
  });

  /**
   * V3.0 — Dịch vụ ghi dữ liệu riêng phía server cho Quỹ chung (KNA_Quy_chi_chung · Nhật ký quỹ).
   * Các luồng đọc Google Sheets hiện có giữ nguyên 100% READ-ONLY.
   */
  app.post('/api/sheets/write/common-fund', async (req: Request, res: Response) => {
    try {
      const authHeader = req.header('authorization') || '';
      const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : undefined;
      const sheetsAccessToken = req.header('x-google-sheets-token')?.trim() || undefined;

      const body = req.body as {
        mode?: 'demo' | 'live';
        actor?: WorkspaceMemberRecord;
        workspace?: WorkspaceConfig;
        payload?: CommonFundSheetWritePayload;
      };

      if (!body?.actor || !body?.workspace || !body?.payload) {
        res.status(400).json({
          ok: false,
          requestId: res.locals.requestId,
          code: 'INVALID_WRITE_PAYLOAD',
          message: 'Thiếu thông tin người thực hiện, cấu hình workspace hoặc dữ liệu Quỹ chung.',
        });
        return;
      }

      const mode = body.mode === 'live' ? 'live' : 'demo';
      if (mode === 'live' && bearerToken) {
        try {
          const verified = await verifyFirebaseIdToken(bearerToken);
          if (verified.uid !== body.actor.uid && verified.email !== body.actor.email.toLowerCase()) {
            res.status(403).json({
              ok: false,
              requestId: res.locals.requestId,
              code: 'ACTOR_TOKEN_MISMATCH',
              message: 'Phiên đăng nhập không khớp với hồ sơ thành viên đang thực hiện ghi.',
            });
            return;
          }
        } catch (err) {
          res.status(401).json({
            ok: false,
            requestId: res.locals.requestId,
            code: 'INVALID_FIREBASE_TOKEN',
            message: err instanceof Error ? err.message : 'Phiên đăng nhập không hợp lệ.',
          });
          return;
        }
      }

      const result = await executeCommonFundSheetWrite({
        actor: body.actor,
        workspace: body.workspace,
        mode,
        payload: body.payload,
        accessToken: sheetsAccessToken,
      });

      const httpStatus = result.ok
        ? 200
        : result.code === 'FORBIDDEN_COMMON_FUND_WRITE' ||
            result.code === 'TAB_LOCKED' ||
            result.code === 'ENTITY_OUT_OF_SCOPE' ||
            result.code === 'ACTOR_INACTIVE'
          ? 403
          : result.code === 'PERIOD_LOCKED'
            ? 409
            : 400;

      res.status(httpStatus).json({
        requestId: res.locals.requestId,
        ...result,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        status: 'write_error',
        requestId: res.locals.requestId,
        code: 'INTERNAL_SHEET_WRITE_ERROR',
        message: err instanceof Error ? err.message : 'Lỗi máy chủ khi ghi Quỹ chung về Google Sheets.',
      });
    }
  });

  /**
   * V3.0 — Dịch vụ ghi dữ liệu riêng phía server cho Đầu tư tài chính (KNA_Dau_tu).
   */
  app.post('/api/sheets/write/investment', async (req: Request, res: Response) => {
    try {
      const authHeader = req.header('authorization') || '';
      const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : undefined;
      const sheetsAccessToken = req.header('x-google-sheets-token')?.trim() || undefined;

      const body = req.body as {
        mode?: 'demo' | 'live';
        actor?: WorkspaceMemberRecord;
        workspace?: WorkspaceConfig;
        payload?: InvestmentSheetWritePayload;
      };

      if (!body?.actor || !body?.workspace || !body?.payload) {
        res.status(400).json({
          ok: false,
          requestId: res.locals.requestId,
          code: 'INVALID_WRITE_PAYLOAD',
          message: 'Thiếu thông tin người thực hiện, cấu hình workspace hoặc dữ liệu Đầu tư.',
        });
        return;
      }

      const mode = body.mode === 'live' ? 'live' : 'demo';
      if (mode === 'live' && bearerToken) {
        try {
          const verified = await verifyFirebaseIdToken(bearerToken);
          if (verified.uid !== body.actor.uid && verified.email !== body.actor.email.toLowerCase()) {
            res.status(403).json({
              ok: false,
              requestId: res.locals.requestId,
              code: 'ACTOR_TOKEN_MISMATCH',
              message: 'Phiên đăng nhập không khớp với hồ sơ thành viên đang thực hiện ghi.',
            });
            return;
          }
        } catch (err) {
          res.status(401).json({
            ok: false,
            requestId: res.locals.requestId,
            code: 'INVALID_FIREBASE_TOKEN',
            message: err instanceof Error ? err.message : 'Phiên đăng nhập không hợp lệ.',
          });
          return;
        }
      }

      const result = await executeInvestmentSheetWrite({
        actor: body.actor,
        workspace: body.workspace,
        mode,
        payload: body.payload,
        accessToken: sheetsAccessToken,
      });

      const httpStatus = result.ok
        ? 200
        : result.code === 'FORBIDDEN_INVESTMENT_WRITE' ||
            result.code === 'TAB_LOCKED' ||
            result.code === 'ENTITY_OUT_OF_SCOPE' ||
            result.code === 'ACTOR_INACTIVE'
          ? 403
          : result.code === 'PERIOD_LOCKED'
            ? 409
            : 400;

      res.status(httpStatus).json({
        requestId: res.locals.requestId,
        ...result,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        status: 'write_error',
        requestId: res.locals.requestId,
        code: 'INTERNAL_SHEET_WRITE_ERROR',
        message: err instanceof Error ? err.message : 'Lỗi máy chủ khi ghi Đầu tư tài chính về Google Sheets.',
      });
    }
  });

  /**
   * V3.1.1 — 4 endpoint ghi riêng biệt cho 4 tab của KNA_Dau_tu:
   * - /api/sheets/write/stock-transaction (Giao dịch cổ phiếu)
   * - /api/sheets/write/term-deposit (Tiền gửi)
   * - /api/sheets/write/closing-price (Giá đóng cửa)
   * - /api/sheets/write/investment-account (Danh mục tài khoản)
   */
  const registerInvestmentTabWriteRoute = <TPayload>(
    routePath: string,
    executor: (args: {
      actor: WorkspaceMemberRecord;
      workspace: WorkspaceConfig;
      mode: 'demo' | 'live';
      payload: TPayload;
      accessToken?: string;
    }) => Promise<{ ok: boolean; code?: string; status: string; message: string }>,
  ) => {
    app.post(routePath, async (req: Request, res: Response) => {
      try {
        const authHeader = req.header('authorization') || '';
        const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
          ? authHeader.slice(7).trim()
          : undefined;
        const sheetsAccessToken = req.header('x-google-sheets-token')?.trim() || undefined;
        const body = req.body as {
          mode?: 'demo' | 'live';
          actor?: WorkspaceMemberRecord;
          workspace?: WorkspaceConfig;
          payload?: TPayload;
        };
        if (!body?.actor || !body?.workspace || !body?.payload) {
          res.status(400).json({
            ok: false,
            requestId: res.locals.requestId,
            code: 'INVALID_WRITE_PAYLOAD',
            message: 'Thiếu thông tin người thực hiện, cấu hình workspace hoặc dữ liệu ghi KNA_Dau_tu.',
          });
          return;
        }
        const mode = body.mode === 'live' ? 'live' : 'demo';
        if (mode === 'live' && bearerToken) {
          try {
            const verified = await verifyFirebaseIdToken(bearerToken);
            if (
              verified.uid !== body.actor.uid &&
              verified.email !== body.actor.email.toLowerCase()
            ) {
              res.status(403).json({
                ok: false,
                requestId: res.locals.requestId,
                code: 'ACTOR_TOKEN_MISMATCH',
                message: 'Phiên đăng nhập không khớp với hồ sơ thành viên đang thực hiện ghi.',
              });
              return;
            }
          } catch (err) {
            res.status(401).json({
              ok: false,
              requestId: res.locals.requestId,
              code: 'INVALID_FIREBASE_TOKEN',
              message: err instanceof Error ? err.message : 'Phiên đăng nhập không hợp lệ.',
            });
            return;
          }
        }

        const result = await executor({
          actor: body.actor,
          workspace: body.workspace,
          mode,
          payload: body.payload,
          accessToken: sheetsAccessToken,
        });

        const httpStatus = result.ok
          ? 200
          : result.code === 'FORBIDDEN_INVESTMENT_WRITE' ||
              result.code === 'TAB_LOCKED' ||
              result.code === 'ENTITY_OUT_OF_SCOPE' ||
              result.code === 'ACTOR_INACTIVE'
            ? 403
            : result.code === 'PERIOD_LOCKED' ||
                result.code === 'RETRY_LOCKED_NEEDS_RECONCILIATION'
              ? 409
              : 400;

        res.status(httpStatus).json({
          requestId: res.locals.requestId,
          ...result,
        });
      } catch (err) {
        res.status(500).json({
          ok: false,
          status: 'write_error',
          requestId: res.locals.requestId,
          code: 'INTERNAL_SHEET_WRITE_ERROR',
          message:
            err instanceof Error ? err.message : 'Lỗi máy chủ khi ghi dữ liệu KNA_Dau_tu.',
        });
      }
    });
  };

  registerInvestmentTabWriteRoute<StockTransactionSheetPayload>(
    '/api/sheets/write/stock-transaction',
    executeStockTransactionSheetWrite,
  );
  registerInvestmentTabWriteRoute<TermDepositSheetPayload>(
    '/api/sheets/write/term-deposit',
    executeTermDepositSheetWrite,
  );
  registerInvestmentTabWriteRoute<StockClosingPriceSheetPayload>(
    '/api/sheets/write/closing-price',
    executeClosingPriceSheetWrite,
  );
  registerInvestmentTabWriteRoute<InvestmentAccountSheetPayload>(
    '/api/sheets/write/investment-account',
    executeInvestmentAccountSheetWrite,
  );

  app.get('/api/sheets/write/status/:idempotencyKey', (req: Request, res: Response) => {
    const key = String(req.params.idempotencyKey || '').trim();
    if (!key) {
      res.status(400).json({ ok: false, message: 'Thiếu idempotencyKey.' });
      return;
    }
    const found = getSheetWriteStatusByIdempotencyKey(key);
    if (!found) {
      res.status(404).json({ ok: false, message: 'Không tìm thấy trạng thái ghi cho khóa này.' });
      return;
    }
    res.json({ ok: true, requestId: res.locals.requestId, result: found });
  });

  /**
   * Phân tích đoạn chat tự nhiên (kèm ảnh hóa đơn tùy chọn) cho Quỹ chi chung bằng Gemini Interactions API
   * (gemini-helium, server-side) kết hợp bộ quy tắc chuẩn 6 nhóm chi & 9 đơn vị của KNA_Quy_chi_chung.
   */
  app.post('/api/common-fund/parse-chat', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        message?: string;
        imageBase64?: string | null;
        imageMimeType?: string | null;
        currentDraft?: CommonFundChatDraft | null;
        entities?: WorkspaceConfig['entities'];
        referenceDateISO?: string;
        defaultEntityId?: string;
        actorName?: string;
        currentFundBalanceVnd?: number | null;
      };

      const message = typeof body?.message === 'string' ? body.message.trim() : '';
      const hasImage = typeof body?.imageBase64 === 'string' && body.imageBase64.trim().length > 20;
      if (!message && !hasImage) {
        res.status(400).json({
          ok: false,
          requestId: res.locals.requestId,
          error: 'Vui lòng nhập nội dung chat hoặc đính kèm ảnh hóa đơn để phân tích.',
        });
        return;
      }

      if (message.length > 2000) {
        res.status(400).json({
          ok: false,
          requestId: res.locals.requestId,
          error: 'Nội dung tin nhắn quá dài (tối đa 2.000 ký tự).',
        });
        return;
      }

      if (hasImage && body.imageBase64!.length > 6 * 1024 * 1024) {
        res.status(400).json({
          ok: false,
          requestId: res.locals.requestId,
          error: 'Ảnh hóa đơn vượt quá dung lượng cho phép (tối đa ~4MB).',
        });
        return;
      }

      const entities = Array.isArray(body?.entities) ? body.entities : [];
      const referenceDateISO =
        typeof body?.referenceDateISO === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.referenceDateISO)
          ? body.referenceDateISO
          : new Date().toISOString().slice(0, 10);
      const defaultEntityId =
        typeof body?.defaultEntityId === 'string' && body.defaultEntityId.trim()
          ? body.defaultEntityId.trim()
          : entities[0]?.id || 'KNA-HOLDINGS';

      const result = await parseCommonFundChatWithGeminiHybrid({
        message: message || 'Trích xuất thông tin khoản chi từ ảnh hóa đơn đính kèm',
        imageBase64: hasImage ? body.imageBase64 : null,
        imageMimeType: hasImage ? body.imageMimeType ?? 'image/jpeg' : null,
        currentDraft: body?.currentDraft ?? null,
        entities,
        referenceDateISO,
        defaultEntityId,
        actorName: typeof body?.actorName === 'string' ? body.actorName.trim().slice(0, 100) : undefined,
        currentFundBalanceVnd:
          typeof body?.currentFundBalanceVnd === 'number' && Number.isFinite(body.currentFundBalanceVnd)
            ? body.currentFundBalanceVnd
            : null,
      });

      res.json({
        ok: true,
        requestId: res.locals.requestId,
        result,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        requestId: res.locals.requestId,
        error:
          err instanceof Error
            ? err.message
            : 'Không thể phân tích nội dung chat Quỹ chung lúc này.',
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

