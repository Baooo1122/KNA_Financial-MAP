import React, { useMemo, useState } from 'react';
import { ProjectExposure } from '../components/charts/ProjectExposure.tsx';
import {
  ArrowUpRight,
  Bell,
  Clock,
  UserPlus,
} from 'lucide-react';
import {
  AlertBanner,
  Button,
  Card,
  DataTableContainer,
  KpiCard,
  PageHeader,
  SelectInput,
  StatusBadge,
  TableCell,
  TableEmptyRow,
  TableHeadCell,
  TableRow,
} from '../design-system/index.ts';
import { useFinance } from '../context/FinanceContext.tsx';
import { formatDateVN, formatVND } from '../domain/engine.ts';
import {
  computeAdminProjectControlSummary,
  isSoleSystemAdmin,
  type AdminProjectControlRow,
} from '../domain/projectManagement.ts';

function statusToneForRow(
  status: AdminProjectControlRow['handlingStatus'],
): 'neutral' | 'info' | 'warning' | 'danger' | 'success' {
  switch (status) {
    case 'on_track':
      return 'success';
    case 'delayed':
    case 'missing_date':
      return 'danger';
    case 'pending_approval':
    case 'pending_reconciliation':
    case 'needs_lead':
    case 'waiting_acceptance':
      return 'warning';
    case 'completed_uncollected':
      return 'info';
  }
}

export default function ProjectControlCenterView() {
  const {
    activeV22Member,
    contracts,
    transactions,
    receiptAllocations,
    reconciliationOverrides,
    projects,
    projectTasks,
    collectionSchedules,
    collectionForecastChanges,
    memberInviteRequests,
    projectReminderSettings,
    referenceDateISO,
    openProjectWorkspace,
    openReconciliationModal,
    openArchiveView,
    setActiveTab,
    reviewCollectionForecastChange,
    reviewMemberInviteRequest,
    updateProjectReminderSettings,
    getForecastChangeMinBalanceImpact,
  } = useFinance();

  const isAdmin = isSoleSystemAdmin(activeV22Member);
  const [filterLead, setFilterLead] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<'delta' | 'amount' | 'progress'>('delta');

  const summary = useMemo(
    () =>
      computeAdminProjectControlSummary({
        contracts,
        projects,
        tasks: projectTasks,
        schedules: collectionSchedules,
        forecastChanges: collectionForecastChanges,
        transactions,
        receiptAllocations,
        referenceDateISO,
        reconciliationOverrides,
      }),
    [
      contracts,
      projects,
      projectTasks,
      collectionSchedules,
      collectionForecastChanges,
      transactions,
      receiptAllocations,
      referenceDateISO,
      reconciliationOverrides,
    ],
  );

  const filteredRows = useMemo(() => {
    return summary.rows
      .filter((r) => (filterLead === 'ALL' ? true : r.leadUid === filterLead))
      .filter((r) => {
        if (filterStatus === 'RISK') return r.handlingStatus !== 'on_track';
        if (filterStatus === 'MISSING_DATE') return r.handlingStatus === 'missing_date';
        if (filterStatus === 'PENDING_RECON') return r.hasPendingReconciliation;
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'amount') return b.impactedAmount - a.impactedAmount;
        if (sortBy === 'progress') return a.workProgressPct - b.workProgressPct;
        return (b.deltaDays ?? -999) - (a.deltaDays ?? -999);
      });
  }, [summary.rows, filterLead, filterStatus, sortBy]);

  const pendingApprovals = useMemo(
    () => collectionForecastChanges.filter((c) => c.approvalStatus === 'PENDING_ADMIN_APPROVAL'),
    [collectionForecastChanges],
  );

  const pendingInvites = useMemo(
    () => memberInviteRequests.filter((r) => r.status === 'PENDING'),
    [memberInviteRequests],
  );

  const leadOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of projects) {
      if (p.leadUid && p.leadName) map.set(p.leadUid, p.leadName);
    }
    return Array.from(map.entries());
  }, [projects]);

  if (!isAdmin) {
    return (
      <div className="space-y-4">
        <PageHeader title="Tiến độ dự án & Dòng tiền" />
        <AlertBanner tone="danger" title="Khu vực chỉ dành cho Admin hệ thống">
          Trung tâm kiểm soát tiến độ dự án &amp; tác động dòng tiền toàn công ty chỉ hiển thị cho
          Root Admin.
        </AlertBanner>
      </div>
    );
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        title="Tiến độ dự án & Dòng tiền"
        meta={
          <>
            <span>Admin Control Center</span>
            <span aria-hidden="true">·</span>
            <span>Giám sát toàn bộ dự án, deadline và tác động dòng tiền 13 tuần</span>
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              rightIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
              onClick={() => setActiveTab('forecast')}
            >
              Mở Dự báo 13 tuần
            </Button>
            <Button
              variant="secondary"
              size="sm"
              rightIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
              onClick={() => openArchiveView({ subTab: 'contracts' })}
            >
              Danh mục hợp đồng
            </Button>
          </div>
        }
      />

      {/* 11 Admin KPIs (Section 13) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3">
        <KpiCard label="DA đang triển khai" value={summary.totalActiveProjects} tone="brand" />
        <KpiCard
          label="DA chưa có Lead"
          value={summary.projectsWithoutLead}
          tone={summary.projectsWithoutLead > 0 ? 'warning' : 'positive'}
        />
        <KpiCard
          label="DA chưa tạo việc"
          value={summary.projectsWithoutTasks}
          tone={summary.projectsWithoutTasks > 0 ? 'warning' : 'default'}
        />
        <KpiCard
          label="DA thiếu deadline"
          value={summary.projectsMissingDeadline}
          tone={summary.projectsMissingDeadline > 0 ? 'warning' : 'default'}
        />
        <KpiCard
          label="DA thiếu ngày thu"
          value={summary.projectsMissingCollectionDate}
          tone={summary.projectsMissingCollectionDate > 0 ? 'negative' : 'positive'}
        />
        <KpiCard
          label="DA có rủi ro trễ"
          value={summary.atRiskProjects}
          tone={summary.atRiskProjects > 0 ? 'negative' : 'positive'}
        />
        <KpiCard label="DA chờ nghiệm thu" value={summary.waitingAcceptanceProjects} tone="default" />
        <KpiCard
          label="Xong việc · Chưa thu"
          value={summary.completedNotCollectedProjects}
          tone={summary.completedNotCollectedProjects > 0 ? 'warning' : 'default'}
        />
        <KpiCard
          label="Phải thu rủi ro"
          value={formatVND(summary.totalAtRiskReceivableAmount, true)}
          subtext={
            summary.totalUnallocatedReceivedCash > 0
              ? `Đợt chưa khớp: ${formatVND(summary.totalUnmatchedInstallmentObligation, true)} · Tiền chờ PB: ${formatVND(summary.totalUnallocatedReceivedCash, true)}`
              : undefined
          }
          tone={summary.totalAtRiskReceivableAmount > 0 ? 'negative' : 'positive'}
        />
        <KpiCard
          label="Lùi thu trong tuần"
          value={formatVND(summary.shiftedWithinWeekAmount, true)}
          tone={summary.shiftedWithinWeekAmount > 0 ? 'warning' : 'default'}
        />
        <KpiCard
          label="Dịch sang tháng sau"
          value={formatVND(summary.shiftedToNextMonthAmount, true)}
          tone={summary.shiftedToNextMonthAmount > 0 ? 'negative' : 'default'}
        />
      </div>

      {/* Hàng chờ Admin phê duyệt đổi ngày thu & Đề nghị mời thành viên */}
      {(pendingApprovals.length > 0 || pendingInvites.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {pendingApprovals.length > 0 && (
            <Card padding="md" className="space-y-3">
              <h2 className="text-sm font-semibold text-[#9A4A10] flex items-center gap-1.5">
                <Clock className="w-4 h-4" />
                Yêu cầu đổi ngày dự kiến thu chờ Admin duyệt ({pendingApprovals.length})
              </h2>
              <div className="divide-y divide-[#E6EBF7] text-xs">
                {pendingApprovals.map((chg) => {
                  const impact = getForecastChangeMinBalanceImpact(chg);
                  return (
                    <div key={chg.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <p className="font-mono font-semibold text-[#232B78]">
                          {chg.contractCode} · {chg.installmentCode} · Số tiền:{' '}
                          {formatVND(impact.amount)}
                        </p>
                        <p className="font-mono text-[#334155]">
                          Ngày cũ: {impact.oldDate ? formatDateVN(impact.oldDate) : 'Chưa có'} → Ngày mới:{' '}
                          <strong>{formatDateVN(impact.newDate)}</strong>
                          {impact.deltaDays !== null
                            ? ` (${impact.deltaDays >= 0 ? '+' : ''}${impact.deltaDays} ngày)`
                            : ''}
                          {' · '}Tuần dự báo:{' '}
                          <strong>
                            {impact.oldForecastWeek ? `W${impact.oldForecastWeek}` : 'Ngoài 13T'} →{' '}
                            {impact.newForecastWeek ? `W${impact.newForecastWeek}` : 'Ngoài 13T'}
                          </strong>
                        </p>
                        <p className="font-mono text-[11px] rounded bg-[#FFFBEB] border border-[#FDE68A] px-2 py-1 text-[#78350F]">
                          Tác động số dư thấp nhất 13 tuần:{' '}
                          <strong>{formatVND(impact.beforeMinBalanceVnd, true)}</strong> (
                          {impact.beforeMinBalanceLabel}) →{' '}
                          <strong
                            className={
                              impact.afterMinBalanceVnd < 0 ? 'text-[#B91C1C]' : 'text-[#232B78]'
                            }
                          >
                            {formatVND(impact.afterMinBalanceVnd, true)}
                          </strong>{' '}
                          ({impact.afterMinBalanceLabel}) · Chênh lệch:{' '}
                          <strong
                            className={
                              impact.minBalanceDeltaVnd < 0 ? 'text-[#B91C1C]' : 'text-[#15803D]'
                            }
                          >
                            {impact.minBalanceDeltaVnd >= 0 ? '+' : ''}
                            {formatVND(impact.minBalanceDeltaVnd, true)}
                          </strong>
                        </p>
                        <p className="text-[#475569]">
                          {chg.actorName}: {chg.reason}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() =>
                            reviewCollectionForecastChange({
                              changeId: chg.id,
                              decision: 'APPROVED',
                              reviewNote: 'Admin duyệt áp dụng vào Dự báo 13 tuần.',
                            })
                          }
                        >
                          Duyệt
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() =>
                            reviewCollectionForecastChange({
                              changeId: chg.id,
                              decision: 'REJECTED',
                              reviewNote: 'Từ chối thay đổi ngày thu dự báo.',
                            })
                          }
                        >
                          Từ chối
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          {pendingInvites.length > 0 && (
            <Card padding="md" className="space-y-3">
              <h2 className="text-sm font-semibold text-[#232B78] flex items-center gap-1.5">
                <UserPlus className="w-4 h-4" />
                Đề nghị mời thành viên mới từ Lead ({pendingInvites.length})
              </h2>
              <div className="divide-y divide-[#E6EBF7] text-xs">
                {pendingInvites.map((inv) => (
                  <div key={inv.id} className="py-2.5 flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[#111827]">
                        {inv.requestedFullName} ({inv.requestedEmail})
                      </p>
                      <p className="text-[#475569] mt-0.5">
                        HĐ {inv.contractCode} · Đề nghị bởi {inv.requestedByName}
                      </p>
                      <p className="text-[#64748B] mt-0.5">{inv.reason}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() =>
                          reviewMemberInviteRequest({
                            requestId: inv.id,
                            decision: 'APPROVED',
                            reviewNote: 'Admin đã phê duyệt cấp quyền thành viên dự án.',
                          })
                        }
                      >
                        Duyệt mời
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() =>
                          reviewMemberInviteRequest({
                            requestId: inv.id,
                            decision: 'REJECTED',
                            reviewNote: 'Chưa chấp thuận bổ sung nhân sự ngoài.',
                          })
                        }
                      >
                        Từ chối
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* Bộ lọc & Sắp xếp bảng 14 cột */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <SelectInput
            className="w-48"
            value={filterLead}
            onChange={(e) => setFilterLead(e.target.value)}
          >
            <option value="ALL">Tất cả Lead dự án</option>
            {leadOptions.map(([uid, name]) => (
              <option key={uid} value={uid}>
                {name}
              </option>
            ))}
          </SelectInput>
          <SelectInput
            className="w-48"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
          >
            <option value="ALL">Tất cả trạng thái</option>
            <option value="RISK">Chỉ xem có rủi ro / chậm</option>
            <option value="PENDING_RECON">Chờ đối soát mã đợt</option>
            <option value="MISSING_DATE">Thiếu ngày dự kiến thu</option>
          </SelectInput>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[#64748B]">Sắp xếp theo:</span>
          <SelectInput
            className="w-48"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'delta' | 'amount' | 'progress')}
          >
            <option value="delta">Số ngày lùi thu nhiều nhất</option>
            <option value="amount">Số tiền ảnh hưởng lớn nhất</option>
            <option value="progress">Tiến độ công việc thấp nhất</option>
          </SelectInput>
        </div>
      </div>

      <ProjectExposure rows={filteredRows} contracts={contracts} reference={referenceDateISO}
        open={id => openProjectWorkspace(id, 'collection_plan')} />

      {/* BẢNG CHI TIẾT 14 CỘT (SECTION 13) */}
      <DataTableContainer>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2]">
                <TableHeadCell>Hợp đồng</TableHeadCell>
                <TableHeadCell>Khách hàng</TableHeadCell>
                <TableHeadCell>Lead</TableHeadCell>
                <TableHeadCell>Mốc / Đợt</TableHeadCell>
                <TableHeadCell>Nhân sự</TableHeadCell>
                <TableHeadCell align="right">Tiến độ %</TableHeadCell>
                <TableHeadCell>Deadline gốc</TableHeadCell>
                <TableHeadCell>Deadline hiện tại</TableHeadCell>
                <TableHeadCell>Ngày thu cũ</TableHeadCell>
                <TableHeadCell>Ngày thu mới</TableHeadCell>
                <TableHeadCell align="right">Chênh lệch</TableHeadCell>
                <TableHeadCell align="right">Số tiền ảnh hưởng</TableHeadCell>
                <TableHeadCell>Nguyên nhân</TableHeadCell>
                <TableHeadCell>Trạng thái xử lý</TableHeadCell>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6EBF7]">
              {filteredRows.length === 0 ? (
                <TableEmptyRow colSpan={14} message="Không có dữ liệu dự án khớp bộ lọc." />
              ) : (
                filteredRows.map((row, idx) => (
                  <TableRow
                    key={`${row.projectId}_${row.milestoneOrInstallment}_${idx}`}
                    onClick={() => openProjectWorkspace(row.projectId, 'collection_plan')}
                  >
                    <TableCell className="font-mono font-semibold text-[#232B78] whitespace-nowrap">
                      {row.contractCode}
                    </TableCell>
                    <TableCell className="max-w-[160px] truncate text-[#111827]">
                      {row.customerName}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-[#334155]">{row.leadName}</TableCell>
                    <TableCell className="font-mono whitespace-nowrap">
                      {row.milestoneOrInstallment}
                    </TableCell>
                    <TableCell className="max-w-[150px] truncate text-[#475569]">
                      {row.assigneeNames}
                    </TableCell>
                    <TableCell align="right" numeric className="font-semibold text-[#232B78]">
                      {row.workProgressPct}%
                    </TableCell>
                    <TableCell className="font-mono whitespace-nowrap">
                      {row.originalDeadline ? formatDateVN(row.originalDeadline) : '—'}
                    </TableCell>
                    <TableCell className="font-mono whitespace-nowrap">
                      {row.currentDeadline ? formatDateVN(row.currentDeadline) : '—'}
                    </TableCell>
                    <TableCell className="font-mono whitespace-nowrap text-[#64748B]">
                      {row.oldExpectedCollectionDate ? formatDateVN(row.oldExpectedCollectionDate) : '—'}
                    </TableCell>
                    <TableCell className="font-mono whitespace-nowrap font-semibold text-[#1577AA]">
                      {row.newExpectedCollectionDate
                        ? formatDateVN(row.newExpectedCollectionDate)
                        : 'Chưa có'}
                    </TableCell>
                    <TableCell align="right" numeric>
                      {row.deltaDays !== null ? (
                        <span
                          className={
                            row.deltaDays > 0
                              ? 'font-semibold text-[#B91C1C]'
                              : row.deltaDays < 0
                                ? 'font-semibold text-[#15803D]'
                                : 'text-[#64748B]'
                          }
                        >
                          {row.deltaDays > 0 ? `+${row.deltaDays}d` : `${row.deltaDays}d`}
                        </span>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell align="right" numeric className="font-semibold text-[#111827]">
                      <div>{formatVND(row.impactedAmount, true)}</div>
                      {row.hasPendingReconciliation && row.unallocatedContractCash > 0 && (
                        <div className="text-[10px] font-sans font-normal text-[#9A4A10]">
                          Chờ đối soát {formatVND(row.unallocatedContractCash, true)}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="max-w-[180px] truncate text-[#475569]" title={row.cause}>
                      {row.cause}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div className="flex flex-col items-start gap-1.5">
                        <StatusBadge tone={statusToneForRow(row.handlingStatus)}>
                          {row.handlingLabel}
                        </StatusBadge>
                        {row.unifiedPaymentStatusLabel &&
                          row.unifiedPaymentStatusLabel !== row.handlingLabel && (
                            <span className="text-[10px] text-[#64748B]">
                              {row.unifiedPaymentStatusLabel}
                            </span>
                          )}
                        {isAdmin && row.hasPendingReconciliation && (
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              openReconciliationModal({ contractId: row.contractId });
                            }}
                          >
                            Đối soát
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </tbody>
          </table>
        </div>
      </DataTableContainer>

      {/* Cấu hình ngưỡng nhắc hạn (Admin) */}
      <Card padding="md" className="space-y-3 text-xs">
        <h2 className="text-sm font-semibold text-[#232B78] flex items-center gap-1.5">
          <Bell className="w-4 h-4" />
          Ngưỡng nhắc hạn &amp; cảnh báo nội bộ (chỉ in-app, không gửi ra ngoài)
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <label className="space-y-1">
            <span className="text-[#475569] block">Nhắc sắp đến hạn trước (ngày)</span>
            <SelectInput
              value={String(projectReminderSettings.upcomingDeadlineDays)}
              onChange={(e) =>
                updateProjectReminderSettings({
                  ...projectReminderSettings,
                  upcomingDeadlineDays: Number(e.target.value),
                })
              }
            >
              <option value="1">1 ngày</option>
              <option value="2">2 ngày</option>
              <option value="3">3 ngày</option>
              <option value="5">5 ngày</option>
            </SelectInput>
          </label>
          <label className="space-y-1">
            <span className="text-[#475569] block">Cảnh báo chưa nhận việc sau (ngày)</span>
            <SelectInput
              value={String(projectReminderSettings.unacceptedTaskDays)}
              onChange={(e) =>
                updateProjectReminderSettings({
                  ...projectReminderSettings,
                  unacceptedTaskDays: Number(e.target.value),
                })
              }
            >
              <option value="1">1 ngày</option>
              <option value="2">2 ngày</option>
              <option value="3">3 ngày</option>
            </SelectInput>
          </label>
          <label className="space-y-1">
            <span className="text-[#475569] block">Cảnh báo chờ khách hàng lâu (ngày)</span>
            <SelectInput
              value={String(projectReminderSettings.waitingClientDays)}
              onChange={(e) =>
                updateProjectReminderSettings({
                  ...projectReminderSettings,
                  waitingClientDays: Number(e.target.value),
                })
              }
            >
              <option value="3">3 ngày</option>
              <option value="5">5 ngày</option>
              <option value="7">7 ngày</option>
            </SelectInput>
          </label>
          <label className="space-y-1">
            <span className="text-[#475569] block">Cảnh báo không cập nhật tiến độ (ngày)</span>
            <SelectInput
              value={String(projectReminderSettings.staleUpdateDays)}
              onChange={(e) =>
                updateProjectReminderSettings({
                  ...projectReminderSettings,
                  staleUpdateDays: Number(e.target.value),
                })
              }
            >
              <option value="2">2 ngày</option>
              <option value="4">4 ngày</option>
              <option value="7">7 ngày</option>
            </SelectInput>
          </label>
        </div>
      </Card>
    </div>
  );
}
