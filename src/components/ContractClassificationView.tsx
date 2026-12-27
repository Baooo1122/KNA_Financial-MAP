import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Briefcase,
  Calendar,
  CheckCircle2,
  Clock,
  FolderKanban,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  Tag,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  AlertBanner,
  Button,
  Card,
  DataTableContainer,
  FormField,
  KpiCard,
  ModalDialog,
  SegmentedTabs,
  SelectInput,
  SlideOverDrawer,
  StatusBadge,
  TableCell,
  TableEmptyRow,
  TableHeadCell,
  TableRow,
  TextareaInput,
  TextInput,
} from '../design-system/index.ts';
import { TablePagination } from './TablePagination.tsx';
import { useFinance } from '../context/FinanceContext.tsx';
import {
  computeContractSummary,
  formatDateVN,
  formatVND,
  isActiveRecord,
} from '../domain/engine.ts';
import { paginateRows } from '../domain/reportAggregation.ts';
import {
  buildRetainerForecastSchedule,
  classifyContractRecord,
  computeProjectOperationalAlerts,
  computeProjectProgress,
  computeRetainerKpis,
  filterContractsByMemberAccess,
  isSoleSystemAdmin,
  projectSafeContractForMember,
  type NormalizedContractClass,
  type ProjectStatus,
} from '../domain/projectManagement.ts';
import type { ContractRecord } from '../domain/types.ts';

type ContractSubViewTab = 'ALL' | 'RETAINER' | 'PROJECT';
type RetainerExceptionStatus = 'active' | 'paused' | 'waived';

interface ContractClassificationViewProps {
  searchTerm: string;
  onlyNeedsAttention: boolean;
  showRemovedRecords: boolean;
  onOpenLegacyContractDetail: (contractId: string) => void;
}

const PROJECT_STATUS_META: Record<
  ProjectStatus,
  { label: string; tone: 'neutral' | 'info' | 'warning' | 'danger' | 'success' | 'brand' }
> = {
  PLANNING: { label: 'Lập kế hoạch', tone: 'neutral' },
  IN_PROGRESS: { label: 'Đang triển khai', tone: 'info' },
  AT_RISK: { label: 'Có rủi ro', tone: 'danger' },
  WAITING_ACCEPTANCE: { label: 'Chờ nghiệm thu', tone: 'warning' },
  COMPLETED: { label: 'Hoàn thành', tone: 'success' },
  ON_HOLD: { label: 'Tạm dừng', tone: 'warning' },
  CANCELLED: { label: 'Đã hủy', tone: 'neutral' },
};

const RETAINER_EXCEPTION_STATUS_LABELS: Record<RetainerExceptionStatus, string> = {
  active: 'Điều chỉnh số tiền / ngày thu',
  paused: 'Tạm ngưng kỳ thu',
  waived: 'Miễn thu / Chấm dứt kỳ',
};

export function ContractClassificationView({
  searchTerm,
  onlyNeedsAttention,
  showRemovedRecords,
  onOpenLegacyContractDetail,
}: ContractClassificationViewProps) {
  const {
    workspace,
    contracts,
    transactions,
    receiptAllocations,
    allocationAnalysis,
    reconciliationOverrides,
    entityFilter,
    referenceDateISO,
    activeV22Member,
    v22Members,
    projects,
    projectMemberships,
    projectTasks,
    deadlineChangeRequests,
    collectionSchedules,
    collectionForecastChanges,
    contractTypeOverrides,
    retainerPeriodExceptions,
    retainerRenewals,
    auditLogs,
    openProjectWorkspace,
    openReconciliationModal,
    classifyContractManually,
    upsertRetainerPeriodException,
    confirmRetainerRenewal,
    assignProjectLead,
  } = useFinance();

  const isAdmin = isSoleSystemAdmin(activeV22Member);
  const [activeClassTab, setActiveClassTab] = useState<ContractSubViewTab>('ALL');
  const [onlyUnclassified, setOnlyUnclassified] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Project tab 9 filters
  const [filterLeadUid, setFilterLeadUid] = useState<string>('ALL');
  const [filterAssigneeUid, setFilterAssigneeUid] = useState<string>('ALL');
  const [filterDept, setFilterDept] = useState<string>('ALL');
  const [filterProjectStatus, setFilterProjectStatus] = useState<string>('ALL');
  const [filterDeadlineState, setFilterDeadlineState] = useState<string>('ALL');
  const [filterCollectionState, setFilterCollectionState] = useState<string>('ALL');
  const [filterCashflowRisk, setFilterCashflowRisk] = useState<boolean>(false);
  const [showProjectFilters, setShowProjectFilters] = useState<boolean>(false);

  // Retainer tab filters
  const [filterRetainerRenewal, setFilterRetainerRenewal] = useState<boolean>(false);

  // Modals & Drawers
  const [classifyTarget, setClassifyTarget] = useState<ContractRecord | null>(null);
  const [classifyTargetClass, setClassifyTargetClass] = useState<'RETAINER' | 'PROJECT'>('PROJECT');
  const [classifyReason, setClassifyReason] = useState('');
  const [classifyBusy, setClassifyBusy] = useState(false);

  const [retainerDetailContractId, setRetainerDetailContractId] = useState<string | null>(null);
  const [exMonthKey, setExMonthKey] = useState(() => referenceDateISO.slice(0, 7));
  const [exStatus, setExStatus] = useState<RetainerExceptionStatus>('active');
  const [exAmount, setExAmount] = useState('');
  const [exDate, setExDate] = useState('');
  const [exReason, setExReason] = useState('');
  const [exBusy, setExBusy] = useState(false);

  const [renewEndDate, setRenewEndDate] = useState('');
  const [renewMonthlyFee, setRenewMonthlyFee] = useState('');
  const [renewNote, setRenewNote] = useState('');
  const [renewBusy, setRenewBusy] = useState(false);

  const [assignModalContract, setAssignModalContract] = useState<ContractRecord | null>(null);
  const [assignLeadUid, setAssignLeadUid] = useState('');
  const [assignMemberUids, setAssignMemberUids] = useState<string[]>([]);
  const [assignStartDate, setAssignStartDate] = useState(referenceDateISO);
  const [assignTargetDate, setAssignTargetDate] = useState('');
  const [assignCanViewInstallments, setAssignCanViewInstallments] = useState(false);
  const [assignCanViewTotal, setAssignCanViewTotal] = useState(false);
  const [assignBusy, setAssignBusy] = useState(false);

  const entityShortName = (id: string) =>
    workspace.entities.find((e) => e.id === id)?.shortName || id;

  const queryNorm = searchTerm.trim().toLowerCase();

  // Filter contracts by member access, entity, and active status
  const accessibleContracts = useMemo(() => {
    const base = contracts
      .filter((c) => showRemovedRecords || isActiveRecord(c))
      .filter((c) => entityFilter === 'ALL' || c.entityId === entityFilter);
    return filterContractsByMemberAccess({
      actor: activeV22Member,
      contracts: base,
      memberships: projectMemberships,
      projects,
    });
  }, [contracts, showRemovedRecords, entityFilter, activeV22Member, projects, projectMemberships]);

  // Classify every accessible contract (never auto-guessing missing data)
  const classifiedContracts = useMemo(() => {
    return accessibleContracts.map((contract) => {
      const contractClass = classifyContractRecord(contract, undefined, contractTypeOverrides);
      const summary = computeContractSummary(
        contract,
        transactions,
        referenceDateISO,
        receiptAllocations,
        allocationAnalysis,
        { reconciliationOverrides },
      );
      const project = projects.find((p) => p.contractId === contract.id) ?? null;
      const safe = projectSafeContractForMember({
        actor: activeV22Member,
        contract,
        projectId: project?.id,
        memberships: projectMemberships,
        typeOverrides: contractTypeOverrides,
      });
      const canViewTotal = safe !== null && safe.totalValue !== null;
      const progress = project
        ? computeProjectProgress(
            projectTasks.filter((t) => t.projectId === project.id),
            referenceDateISO,
          )
        : null;
      const alerts = project
        ? computeProjectOperationalAlerts({
            project,
            tasks: projectTasks.filter((t) => t.projectId === project.id),
            schedules: collectionSchedules.filter((s) => s.projectId === project.id),
            referenceDateISO,
            contractSummary: summary,
            viewer: activeV22Member,
            memberships: projectMemberships,
          })
        : [];
      const projMembers = project
        ? projectMemberships.filter((m) => m.projectId === project.id && m.active)
        : [];
      const projSchedules = project
        ? collectionSchedules.filter((s) => s.projectId === project.id)
        : [];
      const projChanges = project
        ? collectionForecastChanges.filter((c) => c.projectId === project.id)
        : [];
      return {
        contract,
        contractClass,
        summary,
        project,
        safe,
        canViewTotal,
        progress,
        alerts,
        projMembers,
        projSchedules,
        projChanges,
      };
    });
  }, [
    accessibleContracts,
    contractTypeOverrides,
    transactions,
    referenceDateISO,
    receiptAllocations,
    allocationAnalysis,
    reconciliationOverrides,
    projects,
    activeV22Member,
    projectMemberships,
    projectTasks,
    collectionSchedules,
    collectionForecastChanges,
  ]);

  // Exact counts for segmented tabs (matching active role access)
  const counts = useMemo(() => {
    let retainer = 0;
    let project = 0;
    let unclassified = 0;
    for (const item of classifiedContracts) {
      if (item.contractClass === 'RETAINER') retainer += 1;
      else if (item.contractClass === 'PROJECT') project += 1;
      else unclassified += 1;
    }
    return {
      all: classifiedContracts.length,
      retainer,
      project,
      unclassified,
    };
  }, [classifiedContracts]);

  // Retainer KPIs
  const retainerKpis = useMemo(() => {
    const retainerSummaries = classifiedContracts
      .filter((c) => c.contractClass === 'RETAINER')
      .map((c) => c.summary);
    return computeRetainerKpis({
      summaries: retainerSummaries,
      transactions,
      receiptAllocations,
      referenceDateISO,
    });
  }, [
    classifiedContracts,
    transactions,
    receiptAllocations,
    referenceDateISO,
  ]);

  // Project KPIs
  const projectKpis = useMemo(() => {
    const projectItems = classifiedContracts.filter((c) => c.contractClass === 'PROJECT');
    const activeProjects = projectItems.filter(
      (c) => !c.project || (c.project.status !== 'COMPLETED' && c.project.status !== 'CANCELLED'),
    ).length;
    const totalValue = projectItems.reduce(
      (s, c) => s + (c.canViewTotal ? c.contract.totalValue : 0),
      0,
    );
    const totalRemaining = projectItems.reduce(
      (s, c) => s + (c.canViewTotal ? c.summary.totalRemaining : 0),
      0,
    );
    const delayedProjects = projectItems.filter(
      (c) => (c.progress?.overdueTaskCount ?? 0) > 0 || c.alerts.some((a) => a.severity === 'danger'),
    ).length;
    const overdueTasks = projectItems.reduce((s, c) => s + (c.progress?.overdueTaskCount ?? 0), 0);
    const pendingReview = projectItems.reduce(
      (s, c) => s + (c.progress?.submittedForReviewCount ?? 0),
      0,
    );
    const missingDates = projectItems.reduce(
      (s, c) =>
        s +
        c.projSchedules.filter((sc) => {
          const instState = c.summary.installmentStates.find((i) => i.code === sc.installmentCode);
          const isPaid = instState ? instState.isPaid : Boolean(sc.actualReceiptDate);
          return !sc.effectiveForecastDate && !isPaid;
        }).length,
      0,
    );
    const shiftedCashflow = projectItems.reduce(
      (s, c) =>
        s +
        c.projChanges
          .filter((ch) => (ch.deltaDays ?? 0) > 0 && ch.approvalStatus !== 'REJECTED')
          .reduce((acc, ch) => acc + ch.remainingReceivableAmount, 0),
      0,
    );
    return {
      activeProjects,
      totalValue,
      totalRemaining,
      delayedProjects,
      overdueTasks,
      pendingReview,
      missingDates,
      shiftedCashflow,
      canShowMoney: projectItems.some((c) => c.canViewTotal) || isAdmin,
    };
  }, [classifiedContracts, isAdmin]);

  // Distinct filter options for Project tab
  const leadOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of projects) {
      if (p.leadUid && p.leadName) map.set(p.leadUid, p.leadName);
    }
    return Array.from(map.entries());
  }, [projects]);

  const assigneeOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of projectMemberships) {
      if (m.active && m.role === 'PROJECT_ASSIGNEE') map.set(m.uid, m.displayName);
    }
    return Array.from(map.entries());
  }, [projectMemberships]);

  const deptOptions = useMemo(() => {
    const set = new Set<string>();
    for (const c of contracts) {
      if (c.owner) set.add(c.owner);
    }
    return Array.from(set);
  }, [contracts]);

  // Active rows filtered by tab, search, attention, and tab-specific filters
  const filteredRows = useMemo(() => {
    return classifiedContracts.filter((item) => {
      if (onlyUnclassified) {
        if (item.contractClass !== 'UNCLASSIFIED') return false;
      } else if (activeClassTab === 'RETAINER') {
        if (item.contractClass !== 'RETAINER') return false;
      } else if (activeClassTab === 'PROJECT') {
        if (item.contractClass !== 'PROJECT') return false;
      }

      if (onlyNeedsAttention) {
        const needs =
          item.summary.isOverdue ||
          item.summary.hasUnscheduledBalance ||
          item.summary.unmatchedWarnings.length > 0 ||
          item.alerts.length > 0 ||
          item.contractClass === 'UNCLASSIFIED';
        if (!needs) return false;
      }

      if (activeClassTab === 'RETAINER' && filterRetainerRenewal) {
        const end = item.contract.endDate;
        if (!end) return false;
        const days = Math.round(
          (new Date(`${end}T00:00:00Z`).getTime() - new Date(`${referenceDateISO}T00:00:00Z`).getTime()) /
            86_400_000,
        );
        if (days < 0 || days > 60) return false;
      }

      if (activeClassTab === 'PROJECT') {
        if (filterLeadUid !== 'ALL') {
          if (filterLeadUid === 'UNASSIGNED') {
            if (item.project?.leadUid) return false;
          } else if (item.project?.leadUid !== filterLeadUid) {
            return false;
          }
        }
        if (filterAssigneeUid !== 'ALL') {
          if (!item.projMembers.some((m) => m.uid === filterAssigneeUid)) return false;
        }
        if (filterDept !== 'ALL' && (item.contract.owner || '') !== filterDept) {
          return false;
        }
        if (filterProjectStatus !== 'ALL') {
          if ((item.project?.status ?? 'PLANNING') !== filterProjectStatus) return false;
        }
        if (filterDeadlineState === 'OVERDUE' && (item.progress?.overdueTaskCount ?? 0) === 0) {
          return false;
        }
        if (filterDeadlineState === 'ON_TRACK' && (item.progress?.overdueTaskCount ?? 0) > 0) {
          return false;
        }
        if (filterCollectionState === 'MISSING_DATE') {
          const hasMissing = item.projSchedules.some((sc) => {
            const instState = item.summary.installmentStates.find(
              (i) => i.code === sc.installmentCode,
            );
            const isPaid = instState ? instState.isPaid : Boolean(sc.actualReceiptDate);
            return !sc.effectiveForecastDate && !isPaid;
          });
          if (!hasMissing) return false;
        }
        if (filterCollectionState === 'SHIFTED') {
          const hasShift = item.projChanges.some((ch) => (ch.deltaDays ?? 0) > 0);
          if (!hasShift) return false;
        }
        if (filterCashflowRisk) {
          const risk =
            item.summary.isOverdue ||
            item.projChanges.some((ch) => (ch.deltaDays ?? 0) > 0) ||
            item.projSchedules.some((sc) => sc.certaintyLevel === 'LOW' || !sc.effectiveForecastDate);
          if (!risk) return false;
        }
      }

      if (!queryNorm) return true;
      const hay = `${item.contract.code} ${item.contract.knaRowId || ''} ${item.contract.counterparty} ${item.contract.title} ${item.contract.owner || ''} ${item.contract.entityId} ${item.project?.leadName || ''}`.toLowerCase();
      return hay.includes(queryNorm);
    });
  }, [
    classifiedContracts,
    onlyUnclassified,
    activeClassTab,
    onlyNeedsAttention,
    filterRetainerRenewal,
    referenceDateISO,
    filterLeadUid,
    filterAssigneeUid,
    filterDept,
    filterProjectStatus,
    filterDeadlineState,
    filterCollectionState,
    filterCashflowRisk,
    queryNorm,
  ]);

  const paginated = useMemo(
    () => paginateRows(filteredRows, page, pageSize),
    [filteredRows, page, pageSize],
  );

  // Selected Retainer Detail Drawer state
  const selectedRetainerItem = useMemo(() => {
    if (!retainerDetailContractId) return null;
    return classifiedContracts.find((c) => c.contract.id === retainerDetailContractId) ?? null;
  }, [retainerDetailContractId, classifiedContracts]);

  const selectedRetainerSchedule = useMemo(() => {
    if (!selectedRetainerItem) return [];
    const contractExceptions = retainerPeriodExceptions.filter(
      (ex) => ex.contractId === selectedRetainerItem.contract.id,
    );
    const latestRenewal =
      retainerRenewals
        .filter((r) => r.contractId === selectedRetainerItem.contract.id)
        .sort((a, b) => b.confirmedAt.localeCompare(a.confirmedAt))[0] ?? null;
    return buildRetainerForecastSchedule({
      contract: selectedRetainerItem.contract,
      exceptions: contractExceptions,
      renewal: latestRenewal,
    });
  }, [selectedRetainerItem, retainerPeriodExceptions, retainerRenewals]);

  const selectedRetainerAllocations = useMemo(() => {
    if (!selectedRetainerItem) return [];
    return allocationAnalysis.resolvedAllocations.filter(
      (r) =>
        r.matchedContract?.id === selectedRetainerItem.contract.id ||
        r.allocation.contractCode === selectedRetainerItem.contract.code,
    );
  }, [selectedRetainerItem, allocationAnalysis]);

  const selectedRetainerAudit = useMemo(() => {
    if (!selectedRetainerItem) return [];
    const code = selectedRetainerItem.contract.code;
    return auditLogs
      .filter(
        (a) =>
          a.targetId === selectedRetainerItem.contract.id ||
          a.summary.includes(code),
      )
      .slice(0, 12);
  }, [selectedRetainerItem, auditLogs]);

  // Open Assign Lead Modal
  const openAssignLeadModal = (contract: ContractRecord) => {
    const existing = projects.find((p) => p.contractId === contract.id);
    const existingMembers = existing
      ? projectMemberships.filter((m) => m.projectId === existing.id && m.active)
      : [];
    const existingLead = existingMembers.find((m) => m.role === 'PROJECT_LEAD');
    setAssignModalContract(contract);
    setAssignLeadUid(existing?.leadUid || existingLead?.uid || '');
    setAssignMemberUids(
      existingMembers.filter((m) => m.role === 'PROJECT_ASSIGNEE').map((m) => m.uid),
    );
    setAssignStartDate(existing?.startDate || contract.effectiveDate || referenceDateISO);
    setAssignTargetDate(existing?.targetDeadline || contract.endDate || '');
    setAssignCanViewInstallments(Boolean(existingLead?.canViewInstallmentAmounts));
    setAssignCanViewTotal(Boolean(existingLead?.canViewContractTotal));
  };

  const handleSaveAssignLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignModalContract || !assignLeadUid) return;
    setAssignBusy(true);
    try {
      await assignProjectLead({
        contractId: assignModalContract.id,
        leadUid: assignLeadUid,
        memberUids: assignMemberUids,
        startDate: assignStartDate,
        targetDeadline: assignTargetDate || undefined,
        canViewInstallmentAmounts: assignCanViewInstallments,
        canViewContractTotal: assignCanViewTotal,
      });
      setAssignModalContract(null);
    } finally {
      setAssignBusy(false);
    }
  };

  const handleSaveClassify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!classifyTarget) return;
    setClassifyBusy(true);
    try {
      await classifyContractManually({
        contractId: classifyTarget.id,
        classifiedAs: classifyTargetClass,
        reason: classifyReason,
      });
      setClassifyTarget(null);
      setClassifyReason('');
    } finally {
      setClassifyBusy(false);
    }
  };

  const handleAddRetainerException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRetainerItem) return;
    setExBusy(true);
    try {
      await upsertRetainerPeriodException({
        contractId: selectedRetainerItem.contract.id,
        periodMonthKey: exMonthKey,
        status: exStatus,
        overrideAmount: exAmount.trim() ? Number(exAmount.replace(/[^\d]/g, '')) : undefined,
        overrideDueDate: exDate.trim() || undefined,
        reason: exReason,
      });
      setExReason('');
      setExAmount('');
      setExDate('');
    } finally {
      setExBusy(false);
    }
  };

  const handleConfirmRenewal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRetainerItem || !renewEndDate) return;
    setRenewBusy(true);
    try {
      await confirmRetainerRenewal({
        contractId: selectedRetainerItem.contract.id,
        renewedEndDate: renewEndDate,
        renewedPeriodicAmount: renewMonthlyFee.trim()
          ? Number(renewMonthlyFee.replace(/[^\d]/g, ''))
          : undefined,
        note: renewNote,
      });
      setRenewEndDate('');
      setRenewMonthlyFee('');
      setRenewNote('');
    } finally {
      setRenewBusy(false);
    }
  };

  const eligibleMembers = useMemo(
    () => v22Members.filter((m) => m.status === 'ACTIVE'),
    [v22Members],
  );

  const renderClassBadge = (cls: NormalizedContractClass) => {
    if (cls === 'RETAINER') return <StatusBadge tone="info">Tư vấn thường xuyên</StatusBadge>;
    if (cls === 'PROJECT') return <StatusBadge tone="brand">Project</StatusBadge>;
    return <StatusBadge tone="warning">Chưa xác định loại</StatusBadge>;
  };

  return (
    <div className="space-y-4">
      {/* Tầng Segmented Tabs bên trong Danh mục hợp đồng */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedTabs<ContractSubViewTab>
            ariaLabel="Phân loại hợp đồng theo mô hình doanh thu"
            value={activeClassTab}
            onChange={(next) => {
              setActiveClassTab(next);
              setOnlyUnclassified(false);
              setPage(1);
            }}
            size="md"
            items={[
              { id: 'ALL', label: 'Tất cả', count: counts.all },
              {
                id: 'RETAINER',
                label: 'Tư vấn thường xuyên',
                count: counts.retainer,
                icon: <RefreshCw className="w-3.5 h-3.5" />,
              },
              {
                id: 'PROJECT',
                label: 'Project',
                count: counts.project,
                icon: <FolderKanban className="w-3.5 h-3.5" />,
              },
            ]}
          />

          {counts.unclassified > 0 && isAdmin && (
            <button
              type="button"
              onClick={() => {
                setActiveClassTab('ALL');
                setOnlyUnclassified((v) => !v);
                setPage(1);
              }}
              className={`h-9 px-3 rounded-[8px] border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                onlyUnclassified
                  ? 'bg-[#FEF6EE] border-[#DF8B42] text-[#9A4A10]'
                  : 'bg-white border-[#DF8B42]/50 text-[#9A4A10] hover:bg-[#FEF6EE]'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              Cần Admin xác minh ({counts.unclassified})
            </button>
          )}
        </div>

        {activeClassTab === 'PROJECT' && (
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowProjectFilters((v) => !v)}
            >
              {showProjectFilters ? 'Ẩn bộ lọc nâng cao' : 'Bộ lọc nâng cao (9 tiêu chí)'}
            </Button>
          </div>
        )}

        {activeClassTab === 'RETAINER' && (
          <button
            type="button"
            aria-pressed={filterRetainerRenewal}
            onClick={() => {
              setFilterRetainerRenewal((v) => !v);
              setPage(1);
            }}
            className={`h-8 px-3 rounded-[8px] border text-xs font-medium transition-colors cursor-pointer ${
              filterRetainerRenewal
                ? 'bg-[#FEF6EE] border-[#DF8B42] text-[#9A4A10]'
                : 'bg-white border-[#DCE2F2] text-[#475569] hover:text-[#232B78]'
            }`}
          >
            {filterRetainerRenewal ? 'Đang lọc: Sắp gia hạn (≤ 60 ngày)' : 'Chỉ xem sắp gia hạn'}
          </button>
        )}
      </div>

      {/* KPI TƯƠNG ỨNG TỪNG TAB */}
      {activeClassTab === 'RETAINER' && (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          <KpiCard
            label="HĐ đang hiệu lực"
            value={retainerKpis.activeCount}
            subtext="Tư vấn định kỳ"
            tone="brand"
          />
          <KpiCard
            label="Monthly Recurring (MRR)"
            value={formatVND(retainerKpis.mrr, true)}
            subtext="Doanh thu tháng"
            tone="brand"
          />
          <KpiCard
            label="Dự kiến thu tháng"
            value={formatVND(retainerKpis.expectedThisMonth, true)}
            subtext={`Tháng ${referenceDateISO.slice(5, 7)}/${referenceDateISO.slice(0, 4)}`}
            tone="default"
          />
          <KpiCard
            label="Thực thu trong tháng"
            value={formatVND(retainerKpis.actualCollectedThisMonth, true)}
            subtext="Đã phân bổ thực nhận"
            tone="positive"
          />
          <KpiCard
            label="Công nợ quá hạn"
            value={formatVND(retainerKpis.overdueAmount, true)}
            subtext="Cần đốc thúc thu"
            tone={retainerKpis.overdueAmount > 0 ? 'negative' : 'positive'}
          />
          <KpiCard
            label="HĐ sắp gia hạn"
            value={retainerKpis.expiringSoonCount}
            subtext="Trong 60 ngày tới"
            tone={retainerKpis.expiringSoonCount > 0 ? 'warning' : 'default'}
            onClick={() => setFilterRetainerRenewal((v) => !v)}
          />
        </div>
      )}

      {activeClassTab === 'PROJECT' && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <KpiCard
              label="Dự án đang triển khai"
              value={projectKpis.activeProjects}
              subtext={`Tổng ${counts.project} HĐ Project`}
              tone="brand"
            />
            <KpiCard
              label="Tổng giá trị Project"
              value={projectKpis.canShowMoney ? formatVND(projectKpis.totalValue, true) : 'Ẩn theo quyền'}
              subtext={
                projectKpis.canShowMoney
                  ? `Còn phải thu: ${formatVND(projectKpis.totalRemaining, true)}`
                  : 'Chỉ Admin / Lead được cấp'
              }
              tone="brand"
            />
            <KpiCard
              label="Dự án chậm / Việc quá hạn"
              value={`${projectKpis.delayedProjects} DA · ${projectKpis.overdueTasks} việc`}
              subtext={`Chờ Lead duyệt: ${projectKpis.pendingReview}`}
              tone={projectKpis.overdueTasks > 0 ? 'negative' : 'positive'}
            />
            <KpiCard
              label="Rủi ro dòng tiền Project"
              value={
                projectKpis.canShowMoney
                  ? formatVND(projectKpis.shiftedCashflow, true)
                  : `${projectKpis.missingDates} đợt thiếu ngày`
              }
              subtext={`Thiếu ngày thu: ${projectKpis.missingDates} đợt`}
              tone={projectKpis.missingDates > 0 || projectKpis.shiftedCashflow > 0 ? 'warning' : 'positive'}
            />
          </div>

          {showProjectFilters && (
            <Card padding="sm" tone="subtle">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <FormField label="Lead phụ trách">
                  <SelectInput
                    value={filterLeadUid}
                    onChange={(e) => {
                      setFilterLeadUid(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="ALL">Tất cả Lead</option>
                    <option value="UNASSIGNED">Chưa chỉ định Lead</option>
                    {leadOptions.map(([uid, name]) => (
                      <option key={uid} value={uid}>
                        {name}
                      </option>
                    ))}
                  </SelectInput>
                </FormField>

                <FormField label="Nhân sự tham gia">
                  <SelectInput
                    value={filterAssigneeUid}
                    onChange={(e) => {
                      setFilterAssigneeUid(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="ALL">Tất cả nhân sự</option>
                    {assigneeOptions.map(([uid, name]) => (
                      <option key={uid} value={uid}>
                        {name}
                      </option>
                    ))}
                  </SelectInput>
                </FormField>

                <FormField label="Phụ trách / Bộ phận">
                  <SelectInput
                    value={filterDept}
                    onChange={(e) => {
                      setFilterDept(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="ALL">Tất cả bộ phận</option>
                    {deptOptions.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </SelectInput>
                </FormField>

                <FormField label="Trạng thái dự án">
                  <SelectInput
                    value={filterProjectStatus}
                    onChange={(e) => {
                      setFilterProjectStatus(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="ALL">Tất cả trạng thái</option>
                    {Object.entries(PROJECT_STATUS_META).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </SelectInput>
                </FormField>

                <FormField label="Tình trạng deadline">
                  <SelectInput
                    value={filterDeadlineState}
                    onChange={(e) => {
                      setFilterDeadlineState(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="ALL">Tất cả</option>
                    <option value="OVERDUE">Có công việc quá hạn</option>
                    <option value="ON_TRACK">Đúng tiến độ</option>
                  </SelectInput>
                </FormField>

                <FormField label="Ngày dự kiến thu">
                  <SelectInput
                    value={filterCollectionState}
                    onChange={(e) => {
                      setFilterCollectionState(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="ALL">Tất cả</option>
                    <option value="MISSING_DATE">Thiếu ngày dự kiến thu</option>
                    <option value="SHIFTED">Đã lùi ngày thu</option>
                  </SelectInput>
                </FormField>

                <div className="flex items-end gap-2 sm:col-span-2">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-[#334155] cursor-pointer h-9 px-3 rounded-[8px] bg-white border border-[#DCE2F2]">
                    <input
                      type="checkbox"
                      checked={filterCashflowRisk}
                      onChange={(e) => {
                        setFilterCashflowRisk(e.target.checked);
                        setPage(1);
                      }}
                      className="rounded border-[#CBD5E1]"
                    />
                    Chỉ xem dự án có rủi ro dòng tiền
                  </label>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setFilterLeadUid('ALL');
                      setFilterAssigneeUid('ALL');
                      setFilterDept('ALL');
                      setFilterProjectStatus('ALL');
                      setFilterDeadlineState('ALL');
                      setFilterCollectionState('ALL');
                      setFilterCashflowRisk(false);
                    }}
                  >
                    Đặt lại bộ lọc
                  </Button>
                </div>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* BẢNG DỮ LIỆU THAY ĐỔI THEO TAB */}
      <DataTableContainer>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              {activeClassTab === 'RETAINER' ? (
                <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2]">
                  <TableHeadCell>Mã HĐ &amp; Pháp nhân</TableHeadCell>
                  <TableHeadCell>Khách hàng</TableHeadCell>
                  <TableHeadCell>Phụ trách</TableHeadCell>
                  <TableHeadCell align="right">Phí tháng (MRR)</TableHeadCell>
                  <TableHeadCell align="right">Đã thu lũy kế</TableHeadCell>
                  <TableHeadCell align="right">Còn phải thu</TableHeadCell>
                  <TableHeadCell>Kỳ tiếp theo &amp; Gia hạn</TableHeadCell>
                  <TableHeadCell>Trạng thái</TableHeadCell>
                  <TableHeadCell align="right">Thao tác</TableHeadCell>
                </tr>
              ) : activeClassTab === 'PROJECT' ? (
                <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2]">
                  <TableHeadCell>Mã HĐ &amp; Pháp nhân</TableHeadCell>
                  <TableHeadCell>Khách hàng &amp; Dự án</TableHeadCell>
                  <TableHeadCell>Lead &amp; Nhân sự</TableHeadCell>
                  <TableHeadCell align="right">Tiến độ việc</TableHeadCell>
                  <TableHeadCell>Trạng thái dự án</TableHeadCell>
                  <TableHeadCell>Ngày thu dự kiến</TableHeadCell>
                  {projectKpis.canShowMoney && (
                    <TableHeadCell align="right">Giá trị / Còn thu</TableHeadCell>
                  )}
                  <TableHeadCell>Cảnh báo</TableHeadCell>
                  <TableHeadCell align="right">Thao tác</TableHeadCell>
                </tr>
              ) : (
                <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2]">
                  <TableHeadCell>Mã HĐ &amp; Pháp nhân</TableHeadCell>
                  <TableHeadCell>Khách hàng &amp; Phân loại</TableHeadCell>
                  <TableHeadCell>Phụ trách / Lead</TableHeadCell>
                  <TableHeadCell align="right">Tổng giá trị</TableHeadCell>
                  <TableHeadCell align="right">Đã thu</TableHeadCell>
                  <TableHeadCell align="right">Còn phải thu</TableHeadCell>
                  <TableHeadCell>Trạng thái</TableHeadCell>
                  <TableHeadCell align="right">Thao tác</TableHeadCell>
                </tr>
              )}
            </thead>
            <tbody className="divide-y divide-[#E6EBF7]">
              {filteredRows.length === 0 ? (
                <TableEmptyRow
                  colSpan={activeClassTab === 'PROJECT' ? 9 : 9}
                  message="Không tìm thấy hợp đồng phù hợp với phân loại và điều kiện lọc hiện tại."
                />
              ) : (
                paginated.items.map((item) => {
                  const { contract, contractClass, summary, project, canViewTotal, progress, alerts, projMembers, projSchedules } = item;
                  const isRemoved = !isActiveRecord(contract);

                  if (activeClassTab === 'RETAINER') {
                    const monthlyFee =
                      contract.periodicAmount ??
                      contract.installments[0]?.expectedAmount ??
                      0;
                    return (
                      <TableRow
                        key={contract.id}
                        onClick={() => setRetainerDetailContractId(contract.id)}
                        className={isRemoved ? 'opacity-70 bg-[#F9FAFB]' : ''}
                      >
                        <TableCell>
                          <span className="font-mono font-semibold text-[#232B78]">{contract.code}</span>
                          <p className="text-xs text-[#64748B] mt-0.5">{entityShortName(contract.entityId)}</p>
                        </TableCell>
                        <TableCell>
                          <p className="font-medium text-[#111827]">{contract.counterparty}</p>
                          <p className="text-xs text-[#64748B] truncate max-w-[220px]">{contract.title}</p>
                        </TableCell>
                        <TableCell className="text-xs text-[#334155]">
                          {contract.owner || 'Chưa gắn'}
                        </TableCell>
                        <TableCell align="right" numeric className="font-semibold text-[#232B78]">
                          {formatVND(monthlyFee)}
                        </TableCell>
                        <TableCell align="right" numeric className="text-[#1577AA]">
                          {formatVND(summary.totalDirectReceived)}
                        </TableCell>
                        <TableCell align="right" numeric className="font-semibold text-[#111827]">
                          {formatVND(summary.totalRemaining)}
                        </TableCell>
                        <TableCell className="text-xs font-mono tabular-nums">
                          <p className="text-[#232B78]">
                            {summary.nextOpenDueDate ? `Kỳ kế: ${formatDateVN(summary.nextOpenDueDate)}` : 'Đã thu hết lịch'}
                          </p>
                          {contract.endDate && (
                            <p className="text-[#64748B] mt-0.5">Hết hạn: {formatDateVN(contract.endDate)}</p>
                          )}
                        </TableCell>
                        <TableCell>
                          {summary.isOverdue ? (
                            <StatusBadge tone="danger">Quá hạn thu</StatusBadge>
                          ) : summary.status === 'completed' ? (
                            <StatusBadge tone="success">Hoàn tất</StatusBadge>
                          ) : (
                            <StatusBadge tone="info">Đang hiệu lực</StatusBadge>
                          )}
                        </TableCell>
                        <TableCell align="right">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRetainerDetailContractId(contract.id);
                            }}
                          >
                            Chi tiết định kỳ
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  }

                  if (activeClassTab === 'PROJECT') {
                    const pStatus = PROJECT_STATUS_META[project?.status ?? 'PLANNING'];
                    const nextSchedule = projSchedules.find((s) => {
                      const instState = summary.installmentStates.find(
                        (i) => i.code === s.installmentCode,
                      );
                      return instState ? !instState.isPaid : !s.actualReceiptDate;
                    });
                    return (
                      <TableRow
                        key={contract.id}
                        onClick={() => {
                          if (project) openProjectWorkspace(project.id, 'overview');
                          else if (isAdmin) openAssignLeadModal(contract);
                        }}
                        className={isRemoved ? 'opacity-70 bg-[#F9FAFB]' : ''}
                      >
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-semibold text-[#232B78]">{contract.code}</span>
                            {project?.isLockedByAdmin && (
                              <Lock className="w-3.5 h-3.5 text-[#9A4A10]" aria-label="Đã khóa Admin" />
                            )}
                          </div>
                          <p className="text-xs text-[#64748B] mt-0.5">{entityShortName(contract.entityId)}</p>
                        </TableCell>
                        <TableCell>
                          <p className="font-medium text-[#111827]">{contract.counterparty}</p>
                          <p className="text-xs text-[#64748B] truncate max-w-[220px]">{contract.title}</p>
                        </TableCell>
                        <TableCell className="text-xs">
                          {project?.leadName ? (
                            <>
                              <p className="font-medium text-[#232B78]">{project.leadName}</p>
                              <p className="text-[#64748B] mt-0.5 inline-flex items-center gap-1">
                                <Users className="w-3 h-3" />
                                {projMembers.filter((m) => m.role === 'PROJECT_ASSIGNEE').length} chuyên viên
                              </p>
                            </>
                          ) : (
                            <StatusBadge tone="warning">Chưa chỉ định Lead</StatusBadge>
                          )}
                        </TableCell>
                        <TableCell align="right" numeric>
                          {progress ? (
                            <div>
                              <span className="font-semibold text-[#232B78]">{progress.workProgressPct}%</span>
                              <p className="text-[11px] text-[#64748B] font-sans">
                                {progress.completedTaskCount}/{progress.validTaskCount} việc
                              </p>
                            </div>
                          ) : (
                            <span className="text-xs text-[#64748B]">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <StatusBadge tone={pStatus.tone}>{pStatus.label}</StatusBadge>
                        </TableCell>
                        <TableCell className="text-xs font-mono tabular-nums">
                          {nextSchedule?.effectiveForecastDate ? (
                            <>
                              <p className="font-semibold text-[#232B78]">
                                {formatDateVN(nextSchedule.effectiveForecastDate)}
                              </p>
                              <p className="text-[11px] text-[#64748B]">
                                {nextSchedule.installmentCode}
                                {nextSchedule.pendingApprovalChangeId ? ' · Chờ duyệt' : ''}
                              </p>
                            </>
                          ) : (
                            <span className="text-[#9A4A10] font-sans font-medium">Chưa có ngày thu</span>
                          )}
                        </TableCell>
                        {projectKpis.canShowMoney && (
                          <TableCell align="right" numeric>
                            {canViewTotal ? (
                              <>
                                <p className="text-xs text-[#64748B]">{formatVND(contract.totalValue, true)}</p>
                                <p className="font-semibold text-[#111827]">{formatVND(summary.totalRemaining, true)}</p>
                              </>
                            ) : (
                              <span className="text-xs text-[#64748B] font-sans">Ẩn theo quyền</span>
                            )}
                          </TableCell>
                        )}
                        <TableCell className="text-xs">
                          {alerts.length > 0 ? (
                            <StatusBadge
                              tone={alerts.some((a) => a.severity === 'danger') ? 'danger' : 'warning'}
                            >
                              {alerts.length} cảnh báo
                            </StatusBadge>
                          ) : (
                            <StatusBadge tone="success">Ổn định</StatusBadge>
                          )}
                        </TableCell>
                        <TableCell align="right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {isAdmin &&
                              (summary.hasPendingReconciliation ||
                                summary.reconciliationConflicts.length > 0) && (
                                <Button
                                  variant="primary"
                                  size="sm"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openReconciliationModal({ contractId: contract.id });
                                  }}
                                >
                                  Đối soát
                                </Button>
                              )}
                            {isAdmin &&
                              !summary.hasPendingReconciliation &&
                              summary.reconciliationConflicts.length === 0 &&
                              reconciliationOverrides.some(
                                (o) => o.status === 'active' && o.contractId === contract.id,
                              ) && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openReconciliationModal({ contractId: contract.id });
                                  }}
                                >
                                  Hoàn tác đối soát
                                </Button>
                              )}
                            {project && (
                              <Button
                                variant="primary"
                                size="sm"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openProjectWorkspace(project.id, 'overview');
                                }}
                              >
                                Mở dự án
                              </Button>
                            )}
                            {isAdmin && (
                              <Button
                                variant="secondary"
                                size="sm"
                                leftIcon={<UserPlus className="w-3.5 h-3.5" />}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openAssignLeadModal(contract);
                                }}
                              >
                                {project?.leadUid ? 'Đổi Lead' : 'Chỉ định Lead'}
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  }

                  // Tab ALL
                  return (
                    <TableRow
                      key={contract.id}
                      onClick={() => {
                        if (contractClass === 'PROJECT' && project) {
                          openProjectWorkspace(project.id, 'overview');
                        } else if (contractClass === 'RETAINER') {
                          setRetainerDetailContractId(contract.id);
                        } else {
                          onOpenLegacyContractDetail(contract.id);
                        }
                      }}
                      className={isRemoved ? 'opacity-70 bg-[#F9FAFB]' : ''}
                    >
                      <TableCell>
                        <span className="font-mono font-semibold text-[#232B78]">{contract.code}</span>
                        <p className="text-xs text-[#64748B] mt-0.5">{entityShortName(contract.entityId)}</p>
                      </TableCell>
                      <TableCell>
                        <p className="font-medium text-[#111827]">{contract.counterparty}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          {renderClassBadge(contractClass)}
                          <span className="text-xs text-[#64748B]">{contract.installments.length} đợt</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-[#334155]">
                        <p className="font-medium text-[#111827]">
                          {project?.leadName || contract.owner || 'Chưa gắn phụ trách'}
                        </p>
                        {project?.leadName && (
                          <p className="text-[11px] text-[#1577AA]">Lead Project</p>
                        )}
                      </TableCell>
                      <TableCell align="right" numeric className="text-[#232B78]">
                        {canViewTotal ? formatVND(contract.totalValue) : '—'}
                      </TableCell>
                      <TableCell align="right" numeric className="text-[#1577AA]">
                        {canViewTotal ? formatVND(summary.totalDirectReceived) : '—'}
                      </TableCell>
                      <TableCell align="right" numeric className="font-semibold text-[#111827]">
                        {canViewTotal ? formatVND(summary.totalRemaining) : '—'}
                      </TableCell>
                      <TableCell className="text-xs">
                        <StatusBadge tone={summary.unifiedStatusTone}>
                          {summary.unifiedStatusLabel}
                        </StatusBadge>
                      </TableCell>
                      <TableCell align="right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {isAdmin &&
                            (summary.hasPendingReconciliation ||
                              summary.reconciliationConflicts.length > 0) && (
                              <Button
                                variant="primary"
                                size="sm"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openReconciliationModal({ contractId: contract.id });
                                }}
                              >
                                Đối soát
                              </Button>
                            )}
                          {isAdmin &&
                            !summary.hasPendingReconciliation &&
                            summary.reconciliationConflicts.length === 0 &&
                            reconciliationOverrides.some(
                              (o) => o.status === 'active' && o.contractId === contract.id,
                            ) && (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openReconciliationModal({ contractId: contract.id });
                                }}
                              >
                                Hoàn tác đối soát
                              </Button>
                            )}
                          {contractClass === 'PROJECT' && project && (
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                openProjectWorkspace(project.id, 'overview');
                              }}
                            >
                              Mở dự án
                            </Button>
                          )}
                          {contractClass === 'PROJECT' && !project && isAdmin && (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                openAssignLeadModal(contract);
                              }}
                            >
                              Chỉ định Lead
                            </Button>
                          )}
                          {contractClass === 'RETAINER' && (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                setRetainerDetailContractId(contract.id);
                              }}
                            >
                              Chi tiết định kỳ
                            </Button>
                          )}
                          {isAdmin && (
                            <Button
                              variant="ghost"
                              size="sm"
                              leftIcon={<Tag className="w-3.5 h-3.5" />}
                              onClick={(e) => {
                                e.stopPropagation();
                                setClassifyTarget(contract);
                                setClassifyTargetClass(
                                  contractClass === 'RETAINER' ? 'PROJECT' : 'RETAINER',
                                );
                                setClassifyReason('');
                              }}
                            >
                              {contractClass === 'UNCLASSIFIED' ? 'Xác minh loại' : 'Đổi loại'}
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <TablePagination
          page={paginated.page}
          pageSize={paginated.pageSize}
          totalItems={paginated.totalItems}
          totalPages={paginated.totalPages}
          startIndex={paginated.startIndex}
          endIndex={paginated.endIndex}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
        />
      </DataTableContainer>

      {/* MODAL PHÂN LOẠI / XÁC MINH LOẠI HỢP ĐỒNG (ADMIN) */}
      <ModalDialog
        open={Boolean(classifyTarget)}
        onClose={() => setClassifyTarget(null)}
        title="Xác minh phân loại hợp đồng"
        subtitle={
          classifyTarget
            ? `${classifyTarget.code} · ${classifyTarget.counterparty} (không thay đổi mã hợp đồng hay dữ liệu lịch sử)`
            : undefined
        }
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setClassifyTarget(null)}>
              Hủy
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={classifyBusy}
              disabled={!classifyReason.trim()}
              onClick={(e) => handleSaveClassify(e)}
            >
              Lưu phân loại
            </Button>
          </>
        }
      >
        <form onSubmit={handleSaveClassify} className="space-y-4">
          <FormField label="Loại hợp đồng chuẩn hóa" required>
            <SelectInput
              value={classifyTargetClass}
              onChange={(e) => setClassifyTargetClass(e.target.value as 'RETAINER' | 'PROJECT')}
            >
              <option value="RETAINER">Tư vấn thường xuyên (RETAINER)</option>
              <option value="PROJECT">Hợp đồng theo dự án (PROJECT)</option>
            </SelectInput>
          </FormField>
          <FormField label="Lý do xác minh / điều chỉnh phân loại" required>
            <TextareaInput
              rows={3}
              value={classifyReason}
              onChange={(e) => setClassifyReason(e.target.value)}
              placeholder="Ví dụ: Đã đối chiếu bản cứng hợp đồng — là gói tư vấn pháp lý theo dự án trọn gói."
            />
          </FormField>
        </form>
      </ModalDialog>

      {/* MODAL CHỈ ĐỊNH LEAD HỢP ĐỒNG PROJECT (ADMIN) */}
      <ModalDialog
        open={Boolean(assignModalContract)}
        onClose={() => setAssignModalContract(null)}
        title="Chỉ định Lead hợp đồng Project"
        subtitle={
          assignModalContract
            ? `${assignModalContract.code} · ${assignModalContract.counterparty}`
            : undefined
        }
        maxWidthClass="max-w-xl"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setAssignModalContract(null)}>
              Đóng
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={assignBusy}
              disabled={!assignLeadUid}
              onClick={(e) => handleSaveAssignLead(e)}
            >
              Lưu chỉ định Lead &amp; mở Project
            </Button>
          </>
        }
      >
        <form onSubmit={handleSaveAssignLead} className="space-y-4">
          <FormField label="Chọn Lead hợp đồng (PROJECT_LEAD)" required>
            <SelectInput
              value={assignLeadUid}
              onChange={(e) => setAssignLeadUid(e.target.value)}
            >
              <option value="">-- Chọn nhân sự làm Lead --</option>
              {eligibleMembers.map((m) => (
                <option key={m.uid} value={m.uid}>
                  {m.displayName} ({m.email})
                </option>
              ))}
            </SelectInput>
          </FormField>

          <FormField label="Nhân sự tham gia thực hiện (PROJECT_ASSIGNEE)">
            <div className="max-h-40 overflow-y-auto rounded-[8px] border border-[#DCE2F2] divide-y divide-[#E6EBF7] bg-[#F8FAFC]">
              {eligibleMembers
                .filter((m) => m.uid !== assignLeadUid)
                .map((m) => {
                  const checked = assignMemberUids.includes(m.uid);
                  return (
                    <label
                      key={m.uid}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer hover:bg-white"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setAssignMemberUids((prev) => [...prev, m.uid]);
                            } else {
                              setAssignMemberUids((prev) => prev.filter((id) => id !== m.uid));
                            }
                          }}
                        />
                        <span className="font-medium text-[#111827] truncate">{m.displayName}</span>
                        <span className="text-[#64748B] truncate">{m.email}</span>
                      </span>
                    </label>
                  );
                })}
            </div>
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Ngày bắt đầu dự án">
              <TextInput
                type="date"
                value={assignStartDate}
                onChange={(e) => setAssignStartDate(e.target.value)}
              />
            </FormField>
            <FormField label="Hạn hoàn thành mục tiêu">
              <TextInput
                type="date"
                value={assignTargetDate}
                onChange={(e) => setAssignTargetDate(e.target.value)}
              />
            </FormField>
          </div>

          <div className="rounded-[10px] border border-[#DCE2F2] bg-[#F8FAFC] p-3 space-y-2">
            <p className="text-xs font-semibold text-[#232B78]">
              Cấu hình bảo mật tài chính cho Lead (mặc định tắt)
            </p>
            <label className="flex items-start gap-2 text-xs text-[#334155] cursor-pointer">
              <input
                type="checkbox"
                checked={assignCanViewInstallments}
                onChange={(e) => setAssignCanViewInstallments(e.target.checked)}
                className="mt-0.5"
              />
              <span>Cho phép Lead xem số tiền từng đợt của riêng hợp đồng này</span>
            </label>
            <label className="flex items-start gap-2 text-xs text-[#334155] cursor-pointer">
              <input
                type="checkbox"
                checked={assignCanViewTotal}
                onChange={(e) => setAssignCanViewTotal(e.target.checked)}
                className="mt-0.5"
              />
              <span>Cho phép Lead xem tổng giá trị của riêng hợp đồng này</span>
            </label>
            <p className="text-[11px] text-[#64748B]">
              Nhân sự thực hiện (Assignee) luôn bị ẩn toàn bộ giá trị hợp đồng và số tiền đợt trong mọi trường hợp.
            </p>
          </div>
        </form>
      </ModalDialog>

      {/* NGĂN KÉO CHI TIẾT HỢP ĐỒNG TƯ VẤN THƯỜNG XUYÊN (7 PHẦN) */}
      <SlideOverDrawer
        open={Boolean(selectedRetainerItem)}
        onClose={() => setRetainerDetailContractId(null)}
        title={
          selectedRetainerItem
            ? `Tư vấn thường xuyên · ${selectedRetainerItem.contract.code}`
            : 'Chi tiết hợp đồng định kỳ'
        }
        subtitle={
          selectedRetainerItem
            ? `${selectedRetainerItem.contract.counterparty} · ${entityShortName(selectedRetainerItem.contract.entityId)}`
            : undefined
        }
        widthClass="max-w-3xl"
      >
        {selectedRetainerItem && (
          <div className="space-y-6 text-xs">
            {/* 1. Thông tin chung */}
            <section className="rounded-[10px] border border-[#DCE2F2] bg-[#F8FAFC] p-4 space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#232B78]">
                1. Thông tin chung
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <span className="text-[#64748B] block">Mã hợp đồng</span>
                  <span className="font-mono font-semibold text-[#232B78]">
                    {selectedRetainerItem.contract.code}
                  </span>
                </div>
                <div>
                  <span className="text-[#64748B] block">Khách hàng</span>
                  <span className="font-medium text-[#111827]">
                    {selectedRetainerItem.contract.counterparty}
                  </span>
                </div>
                <div>
                  <span className="text-[#64748B] block">Phụ trách</span>
                  <span className="text-[#111827]">
                    {selectedRetainerItem.contract.owner || 'Chưa gắn'}
                  </span>
                </div>
                <div>
                  <span className="text-[#64748B] block">Phí định kỳ / tháng</span>
                  <span className="font-mono font-semibold text-[#232B78]">
                    {formatVND(
                      selectedRetainerItem.contract.periodicAmount ??
                        selectedRetainerItem.contract.installments[0]?.expectedAmount ??
                        0,
                    )}
                  </span>
                </div>
                <div>
                  <span className="text-[#64748B] block">Hiệu lực</span>
                  <span className="font-mono text-[#111827]">
                    {selectedRetainerItem.contract.effectiveDate
                      ? formatDateVN(selectedRetainerItem.contract.effectiveDate)
                      : '—'}{' '}
                    →{' '}
                    {selectedRetainerItem.contract.endDate
                      ? formatDateVN(selectedRetainerItem.contract.endDate)
                      : 'Chưa chốt'}
                  </span>
                </div>
                <div>
                  <span className="text-[#64748B] block">Điều khoản thanh toán</span>
                  <span className="text-[#111827]">
                    {selectedRetainerItem.contract.paymentTermsRule ||
                      selectedRetainerItem.contract.billingCycle ||
                      'Định kỳ hàng tháng'}
                  </span>
                </div>
              </div>
            </section>

            {/* 2. Lịch thu định kỳ (chống trùng lặp kỳ từ Google Sheets & xử lý ngoại lệ) */}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[#232B78]">
                  2. Lịch thu định kỳ (chống nhân đôi &amp; ngoại lệ kỳ)
                </h3>
                <span className="text-[11px] text-[#64748B]">
                  Dừng phát sinh sau ngày hết hạn nếu chưa xác nhận gia hạn
                </span>
              </div>
              <div className="overflow-x-auto rounded-[10px] border border-[#DCE2F2]">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-[#F7F9FC] border-b border-[#DCE2F2] text-[#475569]">
                      <th className="px-3 py-2 text-left font-medium">Kỳ tháng</th>
                      <th className="px-3 py-2 text-left font-medium">Ngày đến hạn</th>
                      <th className="px-3 py-2 text-right font-medium">Số tiền dự kiến</th>
                      <th className="px-3 py-2 text-left font-medium">Nguồn lịch</th>
                      <th className="px-3 py-2 text-left font-medium">Ngoại lệ / Ghi chú</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6EBF7]">
                    {selectedRetainerSchedule.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-3 py-4 text-center text-[#64748B]">
                          Không còn kỳ thu định kỳ (đã hết hạn hoặc chấm dứt sớm).
                        </td>
                      </tr>
                    ) : (
                      selectedRetainerSchedule.map((p) => (
                        <tr key={p.periodMonthKey}>
                          <td className="px-3 py-2 font-mono font-semibold text-[#232B78]">
                            {p.periodMonthKey}
                          </td>
                          <td className="px-3 py-2 font-mono">{formatDateVN(p.dueDate)}</td>
                          <td className="px-3 py-2 text-right font-mono font-semibold text-[#111827]">
                            {formatVND(p.expectedAmount)}
                          </td>
                          <td className="px-3 py-2">
                            <StatusBadge tone={p.source === 'google_sheet' ? 'info' : 'neutral'}>
                              {p.source === 'google_sheet' ? 'Từ Google Sheets' : 'Tự động dự phóng'}
                            </StatusBadge>
                          </td>
                          <td className="px-3 py-2 text-[#475569]">
                            {p.exceptionStatus ? (
                              <span className="text-[#9A4A10] font-medium">
                                {RETAINER_EXCEPTION_STATUS_LABELS[p.exceptionStatus]}
                                {p.exceptionReason ? `: ${p.exceptionReason}` : ''}
                              </span>
                            ) : (
                              'Bình thường'
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {isAdmin && (
                <form
                  onSubmit={handleAddRetainerException}
                  className="rounded-[10px] border border-[#DCE2F2] bg-[#F8FAFC] p-3.5 space-y-3"
                >
                  <p className="font-semibold text-[#232B78]">Ghi nhận ngoại lệ kỳ (Tạm ngưng / Giảm giá / Bù kỳ / Chấm dứt sớm)</p>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                    <FormField label="Kỳ tháng (YYYY-MM)">
                      <TextInput
                        type="month"
                        value={exMonthKey}
                        onChange={(e) => setExMonthKey(e.target.value)}
                      />
                    </FormField>
                    <FormField label="Loại ngoại lệ">
                      <SelectInput
                        value={exStatus}
                        onChange={(e) => setExStatus(e.target.value as RetainerExceptionStatus)}
                      >
                        {Object.entries(RETAINER_EXCEPTION_STATUS_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </SelectInput>
                    </FormField>
                    <FormField label="Số tiền mới (nếu đổi)">
                      <TextInput
                        value={exAmount}
                        onChange={(e) => setExAmount(e.target.value)}
                        placeholder="Ví dụ: 30000000"
                      />
                    </FormField>
                    <FormField label="Ngày thu mới (nếu đổi)">
                      <TextInput
                        type="date"
                        value={exDate}
                        onChange={(e) => setExDate(e.target.value)}
                      />
                    </FormField>
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="flex-1 min-w-[200px]">
                      <FormField label="Lý do ngoại lệ" required>
                        <TextInput
                          value={exReason}
                          onChange={(e) => setExReason(e.target.value)}
                          placeholder="Ghi rõ căn cứ thỏa thuận với khách hàng..."
                        />
                      </FormField>
                    </div>
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      loading={exBusy}
                      disabled={!exReason.trim()}
                    >
                      Lưu ngoại lệ kỳ
                    </Button>
                  </div>
                </form>
              )}
            </section>

            {/* 3. Lịch sử thực nhận */}
            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#232B78]">
                3. Lịch sử thực nhận ({selectedRetainerAllocations.length} lần)
              </h3>
              {selectedRetainerAllocations.length === 0 ? (
                <p className="text-[#64748B]">Chưa có khoản thực thu nào được phân bổ cho hợp đồng này.</p>
              ) : (
                <div className="rounded-[10px] border border-[#DCE2F2] divide-y divide-[#E6EBF7]">
                  {selectedRetainerAllocations.slice(0, 8).map((r) => (
                    <div key={r.allocation.id} className="px-3 py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-semibold text-[#232B78]">
                          {r.effectiveDate ? formatDateVN(r.effectiveDate) : '—'}
                        </span>
                        <span className="mx-1.5 text-[#94A3B8]">·</span>
                        <span className="text-[#334155]">
                          {r.allocation.installmentCode || 'Phân bổ HĐ'}
                        </span>
                      </div>
                      <span className="font-mono font-semibold text-[#15803D]">
                        +{formatVND(r.appliedAmount)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 4. Công nợ */}
            <section className="grid grid-cols-3 gap-3">
              <div className="rounded-[10px] border border-[#DCE2F2] p-3">
                <span className="text-[#64748B] block">Tổng theo lịch</span>
                <span className="font-mono font-semibold text-sm text-[#232B78]">
                  {formatVND(selectedRetainerItem.contract.totalValue)}
                </span>
              </div>
              <div className="rounded-[10px] border border-[#DCE2F2] p-3">
                <span className="text-[#64748B] block">Đã thực nhận</span>
                <span className="font-mono font-semibold text-sm text-[#1577AA]">
                  {formatVND(selectedRetainerItem.summary.totalDirectReceived)}
                </span>
              </div>
              <div className="rounded-[10px] border border-[#DCE2F2] p-3">
                <span className="text-[#64748B] block">Còn phải thu</span>
                <span className="font-mono font-semibold text-sm text-[#B91C1C]">
                  {formatVND(selectedRetainerItem.summary.totalRemaining)}
                </span>
              </div>
            </section>

            {/* 5. Gia hạn */}
            <section className="space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#232B78]">
                5. Gia hạn hợp đồng
              </h3>
              {isAdmin ? (
                <form
                  onSubmit={handleConfirmRenewal}
                  className="rounded-[10px] border border-[#DCE2F2] bg-[#F8FAFC] p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end"
                >
                  <FormField label="Ngày hết hạn mới" required>
                    <TextInput
                      type="date"
                      value={renewEndDate}
                      onChange={(e) => setRenewEndDate(e.target.value)}
                    />
                  </FormField>
                  <FormField label="Phí tháng mới (nếu đổi)">
                    <TextInput
                      value={renewMonthlyFee}
                      onChange={(e) => setRenewMonthlyFee(e.target.value)}
                      placeholder="Giữ nguyên nếu trống"
                    />
                  </FormField>
                  <FormField label="Ghi chú gia hạn">
                    <TextInput
                      value={renewNote}
                      onChange={(e) => setRenewNote(e.target.value)}
                      placeholder="Phụ lục gia hạn số..."
                    />
                  </FormField>
                  <div className="sm:col-span-3 flex justify-end">
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      loading={renewBusy}
                      disabled={!renewEndDate}
                    >
                      Xác nhận gia hạn hợp đồng
                    </Button>
                  </div>
                </form>
              ) : (
                <p className="text-[#64748B]">Chỉ Admin mới có quyền xác nhận gia hạn hợp đồng định kỳ.</p>
              )}
            </section>

            {/* 6. Ghi chú */}
            <section className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#232B78]">
                6. Ghi chú hợp đồng
              </h3>
              <p className="rounded-[10px] border border-[#DCE2F2] bg-[#F8FAFC] p-3 text-[#334155]">
                {selectedRetainerItem.contract.serviceDetail ||
                  selectedRetainerItem.contract.cfoControlStatus ||
                  selectedRetainerItem.contract.renewalStatus ||
                  'Chưa có ghi chú bổ sung.'}
              </p>
            </section>

            {/* 7. Lịch sử thay đổi */}
            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#232B78]">
                7. Lịch sử thay đổi
              </h3>
              {selectedRetainerAudit.length === 0 ? (
                <p className="text-[#64748B]">Chưa có nhật ký thay đổi riêng cho hợp đồng này.</p>
              ) : (
                <div className="rounded-[10px] border border-[#DCE2F2] divide-y divide-[#E6EBF7]">
                  {selectedRetainerAudit.map((entry) => (
                    <div key={entry.id} className="px-3 py-2 flex items-start justify-between gap-2">
                      <div>
                        <p className="font-medium text-[#111827]">{entry.summary}</p>
                        <p className="text-[11px] text-[#64748B]">{entry.actorName}</p>
                      </div>
                      <span className="font-mono text-[11px] text-[#64748B] shrink-0">
                        {entry.createdAt.slice(0, 10)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </SlideOverDrawer>
    </div>
  );
}
