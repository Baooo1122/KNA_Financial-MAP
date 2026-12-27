import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AlertBanner, StatusBadge } from '../design-system/index.ts';
import {
  DEMO_CONTRACTS,
  DEMO_RECEIPT_ALLOCATIONS,
  DEMO_REFERENCE_DATE,
  DEMO_TRANSACTIONS,
} from '../domain/demoData.ts';
import {
  analyzeReceiptAllocations,
  computeContractSummary,
  formatVND,
} from '../domain/engine.ts';
import {
  buildDemoProjectBundle,
  buildDemoProjectV22Members,
} from '../domain/projectDemoData.ts';
import {
  canViewProjectFinancialAmounts,
  computeProjectOperationalAlerts,
  formatReconciliationNoticeForAudience,
  isSoleSystemAdmin,
  resolveFinancialMessageAudience,
  type ProjectMembership,
} from '../domain/projectManagement.ts';
import { buildDemoV22Members, type WorkspaceMemberRecord } from '../domain/iamV22.ts';

function renderCollectionPlanHarness(params: {
  viewer: WorkspaceMemberRecord;
  memberships: ProjectMembership[];
}) {
  const bundle = buildDemoProjectBundle();
  const hd004 = DEMO_CONTRACTS.find((c) => c.code === 'HD-2026-004')!;
  const proj004 = bundle.projects.find((p) => p.contractId === hd004.id)!;
  const analysis = analyzeReceiptAllocations({
    transactions: DEMO_TRANSACTIONS,
    allocations: DEMO_RECEIPT_ALLOCATIONS,
    contracts: DEMO_CONTRACTS,
  });
  const summary = computeContractSummary(
    hd004,
    DEMO_TRANSACTIONS,
    DEMO_REFERENCE_DATE,
    DEMO_RECEIPT_ALLOCATIONS,
    analysis,
  );
  const canViewInstallments = canViewProjectFinancialAmounts(
    params.viewer,
    proj004.id,
    params.memberships,
    'installment_amounts',
  );
  const audience = resolveFinancialMessageAudience(params.viewer, proj004.id, params.memberships);
  const isAdmin = isSoleSystemAdmin(params.viewer);
  const alerts = computeProjectOperationalAlerts({
    project: proj004,
    tasks: bundle.projectTasks.filter((t) => t.projectId === proj004.id),
    schedules: bundle.collectionSchedules.filter((s) => s.projectId === proj004.id),
    referenceDateISO: DEMO_REFERENCE_DATE,
    contractSummary: summary,
    viewer: params.viewer,
    memberships: params.memberships,
    audience,
  });

  return renderToStaticMarkup(
    <div>
      {summary.invalidInstallmentAmount > 0 && audience !== 'assignee' && (
        <AlertBanner
          tone="warning"
          title={
            audience === 'financial_authorized'
              ? 'Có khoản tiền thực nhận sai mã đợt — đang chờ Admin đối soát'
              : 'Khoản thanh toán đang chờ bộ phận tài chính đối soát'
          }
        >
          {audience === 'financial_authorized'
            ? `Hợp đồng có ${formatVND(summary.invalidInstallmentAmount)} ghi nhận sai mã đợt thanh toán.`
            : 'Khoản thanh toán đang chờ bộ phận tài chính đối soát.'}
        </AlertBanner>
      )}
      {audience !== 'assignee' &&
        summary.installmentStates.map((inst) => {
          const safeNotice = formatReconciliationNoticeForAudience(
            inst.reconciliationContext,
            audience,
          );
          return (
            <section key={inst.code} data-installment={inst.code}>
              <StatusBadge tone={inst.unifiedStatusTone}>{inst.unifiedStatusLabel}</StatusBadge>
              <span>
                Giá trị đợt:{' '}
                {canViewInstallments ? formatVND(inst.expectedAmount) : 'Ẩn theo cấu hình quyền'}
              </span>
              {safeNotice ? <p>{safeNotice}</p> : null}
              {isAdmin && inst.hasPendingReconciliation ? <button type="button">Đối soát</button> : null}
            </section>
          );
        })}
      <ul data-testid="alerts">
        {alerts.map((a) => (
          <li key={a.id}>
            <strong>{a.title}</strong>
            <span>{a.detail}</span>
          </li>
        ))}
      </ul>
    </div>,
  );
}

describe('Second Acceptance Test — Group 2: Component Rendering Tests (P0-01 & P0-03)', () => {
  const members = [...buildDemoV22Members(), ...buildDemoProjectV22Members()];
  const rootAdmin = members.find((m) => m.email === 'baophamgia.work@gmail.com')!;
  const projectLead = members.find((m) => m.email === 'lead.phaply@k-capital.vn')!;
  const projectAssignee = members.find((m) => m.email === 'vy.phaply@k-capital.vn')!;
  const bundle = buildDemoProjectBundle();
  const hd004 = DEMO_CONTRACTS.find((c) => c.code === 'HD-2026-004')!;
  const proj004 = bundle.projects.find((p) => p.contractId === hd004.id)!;

  it('Rendered HTML for Project Lead WITHOUT money permission contains ZERO financial amounts and ZERO DOT-99', () => {
    const html = renderCollectionPlanHarness({
      viewer: projectLead,
      memberships: bundle.projectMemberships,
    });

    expect(html).toContain('Ẩn theo cấu hình quyền');
    expect(html).toContain('Khoản thanh toán đang chờ bộ phận tài chính đối soát.');
    expect(html).not.toContain('45.000.000');
    expect(html).not.toContain('45,000,000');
    expect(html).not.toContain('180.000.000');
    expect(html).not.toContain('DOT-99');
    expect(html).not.toContain('>Đối soát<');
  });

  it('Rendered HTML for Project Lead WITH money permission displays installment values and reconciliation amount', () => {
    const withMoney = bundle.projectMemberships.map((m) =>
      m.projectId === proj004.id && m.uid === projectLead.uid
        ? { ...m, canViewInstallmentAmounts: true, canViewContractTotal: true }
        : m,
    );
    const html = renderCollectionPlanHarness({
      viewer: projectLead,
      memberships: withMoney,
    });

    expect(html).toContain('180.000.000');
    expect(html).toContain('45.000.000');
    expect(html).toContain('DOT-99');
    // Still not Admin -> no Đối soát button
    expect(html).not.toContain('>Đối soát<');
  });

  it('Rendered HTML for Root Admin displays full financial details and direct Đối soát action button', () => {
    const html = renderCollectionPlanHarness({
      viewer: rootAdmin,
      memberships: bundle.projectMemberships,
    });

    expect(html).toContain('180.000.000');
    expect(html).toContain('45.000.000');
    expect(html).toContain('DOT-99');
    expect(html).toContain('>Đối soát<');
  });

  it('Rendered HTML for Project Assignee contains ZERO payment, installment, or reconciliation information', () => {
    const html = renderCollectionPlanHarness({
      viewer: projectAssignee,
      memberships: bundle.projectMemberships,
    });

    expect(html).not.toContain('45.000.000');
    expect(html).not.toContain('180.000.000');
    expect(html).not.toContain('DOT-99');
    expect(html).not.toContain('đối soát');
    expect(html).not.toContain('Giá trị đợt');
  });

  it('P0-03 UI Contract: ReceiptReconciliationModal includes all mandatory fields and NEVER auto-selects target installment', () => {
    const modalSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ReceiptReconciliationModal.tsx'),
      'utf8',
    );
    const requiredLabels = [
      'Mã sao kê',
      'Ngày thực nhận',
      'Pháp nhân',
      'Hợp đồng đã xác định',
      'Số tiền thực nhận',
      'Mã đợt nguồn',
      'Số dư trước PB',
      'Số tiền đề xuất PB',
      'Số dư sau PB',
      'Lý do điều chỉnh đối soát',
      'Xác nhận đối soát',
      'Hoàn tác',
    ];
    for (const label of requiredLabels) {
      expect(modalSource, `ReceiptReconciliationModal must contain "${label}"`).toContain(label);
    }
    // Verify initialization resets allocationInputs to {} (no pre-selected target installment)
    expect(modalSource).toContain('setAllocationInputs({});');
    // Verify ProjectWorkspaceDrawer never renders raw instState.reconciliationNote or raw h.eventType
    const drawerSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ProjectWorkspaceDrawer.tsx'),
      'utf8',
    );
    expect(drawerSource).not.toContain('{instState.reconciliationNote}');
    expect(drawerSource).toContain('formatReconciliationNoticeForAudience');
    expect(drawerSource).not.toContain('{h.eventType}');
  });
});
