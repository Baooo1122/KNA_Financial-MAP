import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEMO_BANK_ACCOUNTS,
  DEMO_BANK_STATEMENT_CHECKPOINTS,
  DEMO_CONTRACTS,
  DEMO_EXPENSES,
  DEMO_INVESTMENTS,
  DEMO_INVESTMENT_CASHFLOWS,
  DEMO_OVERDUE_ASSESSMENTS,
  DEMO_RECEIPT_ALLOCATIONS,
  DEMO_REFERENCE_DATE,
  DEMO_TRANSACTIONS,
  DEMO_WORKSPACE,
} from './demoData.ts';
import { computeCfoMasterAnalytics, DEMO_CFO_EXTENSIONS } from './cfoExtensions.ts';
import { analyzeReceiptAllocations } from './engine.ts';
import {
  computeExecutiveManagementReport,
  exportManagementReportToCsv,
} from './managementReportEngine.ts';

const ROOT = process.cwd();

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('KNA Finance Hub V2.3 — UI Simplification & Executive Experience', () => {
  it('1. Removes permanent full-row demo banner and technical sync telemetry from App header while keeping compact badge & confirm dialog', () => {
    const appSrc = readSrc('src/App.tsx');

    // Removed full-row permanent demo banner copy
    expect(appSrc).not.toContain('DỮ LIỆU MẪU · Số liệu minh họa cho mục đích kiểm thử');
    expect(appSrc).not.toContain('Đang dùng bộ dữ liệu mẫu.');

    // Removed noisy technical sync status bar elements from global header
    expect(appSrc).not.toContain('Thử gần nhất:');
    expect(appSrc).not.toContain('Phiên bản:');
    expect(appSrc).not.toContain('Chưa có Scheduler máy chủ');
    expect(appSrc).not.toContain('Giãn thử lại');

    // Kept compact header "Dữ liệu mẫu" badge (only in demo mode), menu actions, confirm dialog, and concise update time
    expect(appSrc).toContain("mode === 'demo'");
    expect(appSrc).toContain('Dữ liệu mẫu');
    expect(appSrc).toContain('Làm mới dữ liệu mẫu');
    expect(appSrc).toContain('Sang dữ liệu thực');
    expect(appSrc).toContain('Cập nhật:');
    expect(appSrc).toContain('Chuyển sang Dữ liệu mẫu');
    expect(appSrc).toContain('Giữ Dữ liệu thực');
  });

  it('2. Keeps full technical sync diagnostics intact inside AdminView (Quản trị hệ thống)', () => {
    const adminSrc = readSrc('src/views/AdminView.tsx');

    expect(adminSrc).not.toContain('ReportScopeBar');
    expect(adminSrc).toContain('Lần thử đồng bộ gần nhất');
    expect(adminSrc).toContain('Lần đồng bộ thành công gần nhất');
    expect(adminSrc).toContain('Phiên bản dữ liệu đang hiển thị');
    expect(adminSrc).toContain('Nhật ký đồng bộ');
  });

  it('3. Eliminates redundant global filter repetition from ReportScopeBar and Drilldown Drawer', () => {
    const scopeBarSrc = readSrc('src/components/ReportScopeBar.tsx');
    const drilldownSrc = readSrc('src/components/DashboardKpiDrilldownDrawer.tsx');

    expect(scopeBarSrc).not.toContain('Phạm vi:');
    expect(scopeBarSrc).not.toContain('Ngày chốt:');
    expect(scopeBarSrc).toContain('if (!hasLocalScope && !isCustomCutoff)');

    expect(drilldownSrc).not.toContain('Phạm vi:');
    expect(drilldownSrc).not.toContain('Ngày chốt:');
  });

  it('4. Keeps DataCompletenessBanner strictly exception-only (silent when healthy, actionable on failure)', () => {
    const bannerSrc = readSrc('src/components/DataCompletenessBanner.tsx');

    expect(bannerSrc).toContain('if (!unpublished && !hasStructuralFailure && !hasIncompleteLoad && errorRows === 0)');
    expect(bannerSrc).not.toContain('Bản ghi đã tải:');
    expect(bannerSrc).not.toContain('Số dòng nguồn:');
    expect(bannerSrc).toContain('Nhật ký đồng bộ');
  });

  it('5. Removes technical chart subtitles, Sparkles/AI clichés, and Power BI labels from Executive Dashboard & Overview', () => {
    const overviewSrc = readSrc('src/components/FinancialOverview.tsx');
    const dashboardSrc = readSrc('src/views/DashboardView.tsx');

    expect(overviewSrc).not.toContain('Đầu kỳ → Hoạt động → Đầu tư → Tài trợ → Cuối kỳ (chống cộng trùng quỹ)');
    expect(overviewSrc).not.toContain('Key Insights & Hành động Ưu tiên');
    expect(overviewSrc).not.toContain('Tóm lược điều hành AI');
    expect(overviewSrc).not.toContain('Gemini AI trên số liệu tổng hợp');
    expect(overviewSrc).not.toContain('Sparkles');

    expect(dashboardSrc).not.toContain('FirstTimeIntroCard');
    expect(dashboardSrc).not.toContain('Power BI');
    expect(fs.existsSync(path.join(ROOT, 'src/components/FirstTimeIntroCard.tsx'))).toBe(false);
  });

  it('6. Removes AI branding from Management Report & Quick Entry Drawer and removes raw internal enums from IAM/Approval UI', () => {
    const reportSrc = readSrc('src/views/ManagementReportView.tsx');
    const chatSrc = readSrc('src/components/QuickEntryChatDrawer.tsx');
    const approvalSrc = readSrc('src/views/ApprovalCenterView.tsx');
    const iamSrc = readSrc('src/components/SystemAdminIamPanel.tsx');

    expect(reportSrc).not.toContain('Sparkles');
    expect(reportSrc).not.toContain('Tóm lược AI cho Ban lãnh đạo');
    expect(reportSrc).not.toContain('Lời bình AI bám sát đúng số liệu báo cáo');

    expect(chatSrc).not.toContain('Phân tích AI');
    expect(chatSrc).not.toContain('(Chị A)');

    expect(approvalSrc).not.toContain('(draft_unconfigured)');
    expect(iamSrc).not.toContain('<strong>draft_unconfigured</strong>');
    expect(iamSrc).not.toContain('(KNA Finance Hub V2.2)');
  });

  it('7. Stamps demo mode clearly in exported Management Report CSV so demo data cannot be confused with real KNA Group data', () => {
    const allocationAnalysis = analyzeReceiptAllocations({
      contracts: DEMO_CONTRACTS,
      allocations: DEMO_RECEIPT_ALLOCATIONS,
      transactions: DEMO_TRANSACTIONS,
      asOfDateISO: DEMO_REFERENCE_DATE,
    });
    const cfoAnalytics = computeCfoMasterAnalytics({
      workspace: DEMO_WORKSPACE,
      contracts: DEMO_CONTRACTS,
      receiptAllocations: DEMO_RECEIPT_ALLOCATIONS,
      expenses: DEMO_EXPENSES,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      bankStatementCheckpoints: DEMO_BANK_STATEMENT_CHECKPOINTS,
      transactions: DEMO_TRANSACTIONS,
      investments: DEMO_INVESTMENTS,
      investmentCashflows: DEMO_INVESTMENT_CASHFLOWS,
      overdueAssessments: DEMO_OVERDUE_ASSESSMENTS,
      cfoExtensions: DEMO_CFO_EXTENSIONS,
      entityFilter: 'ALL',
      cutoffDateISO: DEMO_REFERENCE_DATE,
      referenceDateISO: DEMO_REFERENCE_DATE,
      selectedYear: 2026,
      cfoSafetyBufferAmount: 500_000_000,
    });
    const report = computeExecutiveManagementReport({
      spec: { granularity: 'month', year: 2026, month: 11 },
      entityFilter: 'ALL',
      cutoffDateISO: DEMO_REFERENCE_DATE,
      workspace: DEMO_WORKSPACE,
      contracts: DEMO_CONTRACTS,
      expenses: DEMO_EXPENSES,
      bankAccounts: DEMO_BANK_ACCOUNTS,
      transactions: DEMO_TRANSACTIONS,
      investments: DEMO_INVESTMENTS,
      investmentCashflows: DEMO_INVESTMENT_CASHFLOWS,
      allocationAnalysis,
      cfoAnalytics,
    });

    const demoCsv = exportManagementReportToCsv(report, DEMO_WORKSPACE.entities, 'demo');
    expect(demoCsv).toContain('DỮ LIỆU MẪU MINH HỌA');
    expect(demoCsv).toContain('Dữ liệu mẫu (không phải số liệu thực của KNA Group)');
    expect(demoCsv).toContain('Phạm vi pháp nhân');
    expect(demoCsv).toContain('Ngày chốt số liệu');

    const liveCsv = exportManagementReportToCsv(report, DEMO_WORKSPACE.entities, 'live');
    expect(liveCsv).not.toContain('DỮ LIỆU MẪU MINH HỌA');
    expect(liveCsv).toContain('Dữ liệu thực KNA Group');
  });
});
