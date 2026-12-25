import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as DS from '../design-system/index.ts';

const ROOT = process.cwd();

function readFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('KNA Finance Hub V2.4 — Design System & Visual Consistency', () => {
  it('1. Defines complete CSS custom property tokens in src/styles/tokens.css and imports them in src/index.css', () => {
    const tokensCss = readFile('src/styles/tokens.css');
    const indexCss = readFile('src/index.css');

    // Brand tokens preserve KNA Group & K Capital exact hex values
    expect(tokensCss).toContain('--kna-navy-800: #232b78');
    expect(tokensCss).toContain('--kna-sky-500: #1d95d1');
    expect(tokensCss).toContain('--kna-amber-500: #df8b42');

    // Neutral surfaces, borders, ink, semantic statuses, typography, spacing, radii, shadows, motion, z-index
    for (const token of [
      '--surface-canvas',
      '--surface-card',
      '--border-default',
      '--ink-primary',
      '--status-success-text',
      '--status-warning-text',
      '--status-danger-text',
      '--status-info-text',
      '--font-display',
      '--font-sans',
      '--font-mono',
      '--radius-md',
      '--radius-lg',
      '--shadow-popover',
      '--duration-fast',
      '--z-modal',
    ]) {
      expect(tokensCss).toContain(token);
    }

    expect(indexCss).toContain('@import "./styles/tokens.css";');
    expect(indexCss).toContain('.kna-num');
    expect(indexCss).toContain('tabular-nums');
    expect(indexCss).toContain('prefers-reduced-motion');
    expect(indexCss).toContain('@media print');
  });

  it('2. Exports complete TypeScript Design System tokens, chart theme, and core UI components', () => {
    // Brand tokens mirror CSS exactly
    expect(DS.KNA_COLORS.brand.navy).toBe('#232B78');
    expect(DS.KNA_COLORS.brand.sky).toBe('#1D95D1');
    expect(DS.KNA_COLORS.brand.amber).toBe('#DF8B42');
    expect(DS.KNA_CHART_SERIES_PALETTE.length).toBeGreaterThanOrEqual(6);
    expect(DS.KNA_CHART_COLORS.inflow).toBe('#1D95D1');
    expect(DS.KNA_CHART_COLORS.balance).toBe('#232B78');

    // Core UI component exports
    for (const exportName of [
      'Button',
      'StatusBadge',
      'Card',
      'SectionHeader',
      'NumericValue',
      'KpiCard',
      'PageHeader',
      'SegmentedTabs',
      'FormField',
      'TextInput',
      'SelectInput',
      'TextareaInput',
      'DataTableContainer',
      'TableHeadCell',
      'TableCell',
      'TableRow',
      'TableEmptyRow',
      'AlertBanner',
      'ModalDialog',
      'SlideOverDrawer',
    ] as const) {
      expect(DS[exportName]).toBeDefined();
    }
  });

  it('3. Standardizes Recharts color palettes and eliminates off-brand hex typos across chart modules', () => {
    const splitCharts = readFile('src/components/CashflowSplitCharts.tsx');
    const overview = readFile('src/components/FinancialOverview.tsx');
    const reportView = readFile('src/views/ManagementReportView.tsx');
    const dashboardView = readFile('src/views/DashboardView.tsx');
    const investmentsView = readFile('src/views/InvestmentsView.tsx');

    expect(splitCharts).toContain("from '../design-system/chartTheme.ts'");
    expect(splitCharts).toContain('KNA_CHART_GRID_PROPS');
    expect(splitCharts).toContain('KNA_CHART_TOOLTIP_CLASS');

    expect(overview).toContain("from '../design-system/chartTheme.ts'");
    expect(overview).toContain('KNA_CHART_SERIES_PALETTE');
    expect(overview).not.toContain('#1D95D2');
    expect(overview).not.toContain('#E08642');

    expect(reportView).toContain('KNA_CHART_COLORS');
    expect(reportView).toContain('KNA_CHART_GRID_PROPS');

    expect(dashboardView).toContain('KNA_CHART_SERIES_PALETTE');
    expect(investmentsView).toContain('KNA_CHART_SERIES_PALETTE');
  });

  it('4. Applies standardized Design System components across App shell, shared blocks, and all 9 views', () => {
    const appSrc = readFile('src/App.tsx');
    expect(appSrc).toContain("from './design-system/index.ts'");
    expect(appSrc).toContain('<ModalDialog');
    expect(appSrc).toContain('<Button');

    const sharedBlocks = [
      'src/components/DataCompletenessBanner.tsx',
      'src/components/SystemStateBlocks.tsx',
      'src/components/ReturnContextBar.tsx',
      'src/components/TablePagination.tsx',
    ];
    for (const file of sharedBlocks) {
      expect(readFile(file)).toContain("from '../design-system/index.ts'");
    }

    const allNineViews = [
      'src/views/DashboardView.tsx',
      'src/views/ManagementReportView.tsx',
      'src/views/ForecastView.tsx',
      'src/views/InvestmentsView.tsx',
      'src/views/ArchiveView.tsx',
      'src/views/ApprovalCenterView.tsx',
      'src/views/PersonalWorkspaceView.tsx',
      'src/views/FeedbackView.tsx',
      'src/views/AdminView.tsx',
    ];
    for (const viewFile of allNineViews) {
      const src = readFile(viewFile);
      expect(src).toContain("from '../design-system/index.ts'");
      expect(src).toContain('<PageHeader');
    }
  });

  it('5. Enforces anti-slop cleanliness (no border-l-4 bars, no decorative pulse on non-skeleton icons)', () => {
    const dirsToCheck = ['src/components', 'src/views', 'src/design-system'];
    for (const dir of dirsToCheck) {
      const absDir = path.join(ROOT, dir);
      for (const entry of fs.readdirSync(absDir)) {
        if (!entry.endsWith('.tsx')) continue;
        const content = fs.readFileSync(path.join(absDir, entry), 'utf8');
        expect(content, `${dir}/${entry} must not use thick border-l-4`).not.toContain('border-l-4');
        if (entry !== 'SystemStateBlocks.tsx') {
          expect(content, `${dir}/${entry} must not use decorative animate-pulse`).not.toContain(
            'animate-pulse',
          );
        }
      }
    }
  });

  it('6. Provides comprehensive Design System documentation at docs/DESIGN_SYSTEM.md', () => {
    const docPath = path.join(ROOT, 'docs/DESIGN_SYSTEM.md');
    expect(fs.existsSync(docPath)).toBe(true);
    const doc = fs.readFileSync(docPath, 'utf8');

    expect(doc).toContain('KNA Finance Hub');
    expect(doc).toContain('#232B78');
    expect(doc).toContain('#1D95D1');
    expect(doc).toContain('#DF8B42');
    expect(doc).toContain('src/styles/tokens.css');
    expect(doc).toContain('src/design-system/chartTheme.ts');
    expect(doc).toContain('PageHeader');
    expect(doc).toContain('SegmentedTabs');
    expect(doc).toContain('KpiCard');
    expect(doc).toContain('WCAG AA');
    expect(doc).toContain('@media print');
  });
});
