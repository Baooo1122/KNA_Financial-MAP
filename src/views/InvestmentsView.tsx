import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { DataCompletenessBanner } from '../components/DataCompletenessBanner.tsx';
import { TablePagination } from '../components/TablePagination.tsx';
import { useFinance } from '../context/FinanceContext.tsx';
import {
  formatDateVN,
  formatVND,
  isActiveRecord,
  parseAndValidateCalendarDate,
  parseFinancialNumber,
  resolveTransactionFlowGroup,
} from '../domain/engine.ts';
import { paginateRows } from '../domain/reportAggregation.ts';
import type { InvestmentAssetClass, InvestmentRecord } from '../domain/types.ts';

const ASSET_LABELS: Record<InvestmentAssetClass, string> = {
  term_deposit: 'Tiền gửi kỳ hạn',
  bond: 'Trái phiếu',
  equity_fund: 'Quỹ mở & Cổ phiếu',
  capital_project: 'Góp vốn dự án',
};

const ASSET_COLORS: Record<InvestmentAssetClass, string> = {
  term_deposit: '#142554',
  bond: '#208D79',
  equity_fund: '#2FD0B2',
  capital_project: '#5B7DD8',
};

export default function InvestmentsView() {
  const {
    workspace,
    investments,
    transactions,
    entityFilter,
    currentUser,
    referenceDateISO,
    upsertInvestment,
    removeInvestment,
  } = useFinance();

  const [classFilter, setClassFilter] = useState<'ALL' | InvestmentAssetClass>('ALL');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [entityId, setEntityId] = useState(workspace.entities[0]?.id || 'KNA-HOLDINGS');
  const [assetClass, setAssetClass] = useState<InvestmentAssetClass>('term_deposit');
  const [institution, setInstitution] = useState('');
  const [principalText, setPrincipalText] = useState('');
  const [currentValueText, setCurrentValueText] = useState('');
  const [yieldText, setYieldText] = useState('');
  const [realizedText, setRealizedText] = useState('0');
  const [startDate, setStartDate] = useState(referenceDateISO);
  const [maturityDate, setMaturityDate] = useState('');
  const [status, setStatus] = useState<InvestmentRecord['status']>('active');
  const [note, setNote] = useState('');

  const isAdmin = currentUser.role === 'admin';

  useEffect(() => {
    setPage(1);
  }, [entityFilter, classFilter]);

  const scopedInvestments = useMemo(() => {
    return investments.filter((inv) => {
      if (!isActiveRecord(inv)) return false;
      if (entityFilter !== 'ALL' && inv.entityId !== entityFilter) return false;
      if (classFilter !== 'ALL' && inv.assetClass !== classFilter) return false;
      return true;
    });
  }, [investments, entityFilter, classFilter]);

  const paginatedInvestments = useMemo(
    () => paginateRows(scopedInvestments, page, pageSize),
    [scopedInvestments, page, pageSize],
  );

  const otherFinanceTx = useMemo(() => {
    return transactions
      .filter((t) => isActiveRecord(t) && resolveTransactionFlowGroup(t) === 'other_finance')
      .filter((t) => entityFilter === 'ALL' || t.entityId === entityFilter)
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [transactions, entityFilter]);

  const stats = useMemo(() => {
    const totalPrincipal = scopedInvestments.reduce((s, i) => s + i.principalAmount, 0);
    const totalNav = scopedInvestments.reduce((s, i) => s + i.currentValue, 0);
    const totalRealized = scopedInvestments.reduce((s, i) => s + i.realizedIncome, 0);
    const unrealizedGain = totalNav - totalPrincipal;
    const weightedYield =
      totalNav > 0
        ? scopedInvestments.reduce((s, i) => s + i.currentValue * i.expectedYieldPct, 0) / totalNav
        : 0;
    return {
      totalPrincipal,
      totalNav,
      totalRealized,
      unrealizedGain,
      weightedYield: Math.round(weightedYield * 10) / 10,
    };
  }, [scopedInvestments]);

  const allocationData = useMemo(() => {
    const sums = new Map<InvestmentAssetClass, number>();
    for (const inv of scopedInvestments) {
      sums.set(inv.assetClass, (sums.get(inv.assetClass) ?? 0) + inv.currentValue);
    }
    return Array.from(sums.entries()).map(([cls, value]) => ({
      cls,
      name: ASSET_LABELS[cls],
      value,
      color: ASSET_COLORS[cls],
      pct: stats.totalNav > 0 ? Math.round((value / stats.totalNav) * 100) : 0,
    }));
  }, [scopedInvestments, stats.totalNav]);

  const positionComparisonData = useMemo(
    () =>
      scopedInvestments.map((inv) => ({
        code: inv.code,
        vonGoc: Math.round(inv.principalAmount / 1_000_000),
        giaTriNav: Math.round(inv.currentValue / 1_000_000),
      })),
    [scopedInvestments],
  );

  const openCreateModal = () => {
    setEditingId(null);
    setCode(`KCAP-${referenceDateISO.slice(0, 4)}-${String(investments.length + 1).padStart(2, '0')}`);
    setName('');
    setEntityId(entityFilter !== 'ALL' ? entityFilter : workspace.entities[0]?.id || 'KNA-HOLDINGS');
    setAssetClass('term_deposit');
    setInstitution('');
    setPrincipalText('');
    setCurrentValueText('');
    setYieldText('6.5');
    setRealizedText('0');
    setStartDate(referenceDateISO);
    setMaturityDate('');
    setStatus('active');
    setNote('');
    setFormError(null);
    setShowModal(true);
  };

  const openEditModal = (inv: InvestmentRecord) => {
    setEditingId(inv.id);
    setCode(inv.code);
    setName(inv.name);
    setEntityId(inv.entityId);
    setAssetClass(inv.assetClass);
    setInstitution(inv.institution);
    setPrincipalText(String(inv.principalAmount));
    setCurrentValueText(String(inv.currentValue));
    setYieldText(String(inv.expectedYieldPct));
    setRealizedText(String(inv.realizedIncome));
    setStartDate(inv.startDate);
    setMaturityDate(inv.maturityDate);
    setStatus(inv.status);
    setNote(inv.note || '');
    setFormError(null);
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const principal = parseFinancialNumber(principalText);
    const currentVal = parseFinancialNumber(currentValueText || principalText);
    const yieldPct = parseFinancialNumber(yieldText || '0');
    const realized = parseFinancialNumber(realizedText || '0');
    const parsedStart = parseAndValidateCalendarDate(startDate);
    const parsedMat = maturityDate.trim() ? parseAndValidateCalendarDate(maturityDate) : '';

    if (!code.trim() || !name.trim()) {
      setFormError('Vui lòng nhập mã khoản và tên danh mục đầu tư.');
      return;
    }
    if (principal === null || principal <= 0 || currentVal === null || currentVal < 0) {
      setFormError('Vốn gốc và giá trị hiện tại phải là số hợp lệ.');
      return;
    }
    if (yieldPct === null || yieldPct < -100 || yieldPct > 500) {
      setFormError('Lợi suất kỳ vọng phải nằm trong khoảng -100% đến 500%/năm.');
      return;
    }
    if (realized === null) {
      setFormError('Lãi thực nhận phải là số hợp lệ.');
      return;
    }
    if (!parsedStart) {
      setFormError('Ngày giải ngân không hợp lệ (dùng YYYY-MM-DD hoặc DD/MM/YYYY).');
      return;
    }
    if (maturityDate.trim() && !parsedMat) {
      setFormError('Ngày đáo hạn không hợp lệ theo lịch thực.');
      return;
    }
    if (parsedMat && parsedMat < parsedStart) {
      setFormError('Ngày đáo hạn không thể sớm hơn ngày giải ngân.');
      return;
    }

    setSaving(true);
    try {
      const trimmedNote = note.trim();
      await upsertInvestment({
        id: editingId || `inv-${Date.now().toString(36)}`,
        code: code.trim().toUpperCase(),
        entityId,
        assetClass,
        name: name.trim(),
        institution: institution.trim() || 'K Capital Treasury',
        principalAmount: principal,
        currentValue: currentVal,
        expectedYieldPct: yieldPct,
        realizedIncome: realized,
        startDate: parsedStart,
        maturityDate: parsedMat || '',
        status,
        ...(trimmedNote ? { note: trimmedNote } : {}),
      });
      setShowModal(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Không thể lưu khoản đầu tư.');
    } finally {
      setSaving(false);
    }
  };

  const entityShortName = (id: string) =>
    workspace.entities.find((e) => e.id === id)?.shortName || id;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-editorial text-2xl sm:text-3xl font-semibold text-[#0F1C3F] text-balance">
            Đầu tư <span className="italic text-[#208D79]">tài chính</span> K Capital
          </h1>
          <p className="mt-1 text-sm text-[#4B5563]">
            Quản trị nguồn vốn nhàn rỗi, cơ cấu tài sản, lịch đáo hạn thanh khoản và dòng tiền đầu tư (nhóm Dòng tiền khác từ Google Sheet).
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-[7px] bg-[#208D79] hover:bg-[#27AF95] text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Thêm vị thế đầu tư
          </button>
        )}
      </div>

      {/* Thanh kiểm tra độ đầy đủ dữ liệu Tab Đầu tư tài chính */}
      <DataCompletenessBanner
        focusTabKey="investments"
        focusCollection="investments"
        compact
      />

      {/* 4 KPI Danh mục */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-[#DFE6F7] p-5">
          <p className="text-xs font-medium text-[#4B5563]">Tổng vốn gốc giải ngân</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#0F1C3F]">
            {formatVND(stats.totalPrincipal, true)}
          </p>
          <p className="mt-1 text-xs text-[#6B7280]">{scopedInvestments.length} vị thế đang nắm giữ</p>
        </div>
        <div className="bg-white rounded-xl border border-[#DFE6F7] p-5">
          <p className="text-xs font-medium text-[#4B5563]">Giá trị ròng (NAV) hiện tại</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#142554]">
            {formatVND(stats.totalNav, true)}
          </p>
          <p className="mt-1 text-xs font-mono tabular-nums text-[#208D79]">
            {stats.unrealizedGain >= 0 ? '+' : ''}
            {formatVND(stats.unrealizedGain, true)} chênh lệch giá trị
          </p>
        </div>
        <div className="bg-white rounded-xl border border-[#DFE6F7] p-5">
          <p className="text-xs font-medium text-[#4B5563]">Thu nhập & Lãi thực nhận</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#208D79]">
            {formatVND(stats.totalRealized, true)}
          </p>
          <p className="mt-1 text-xs text-[#6B7280]">Đã ghi nhận về tài khoản quỹ</p>
        </div>
        <div className="bg-white rounded-xl border border-[#DFE6F7] p-5">
          <p className="text-xs font-medium text-[#4B5563]">Lợi suất kỳ vọng gia quyền</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#0F1C3F]">
            {stats.weightedYield}%<span className="text-sm font-normal text-[#6B7280]"> /năm</span>
          </p>
          <p className="mt-1 text-xs text-[#6B7280]">Tính theo tỷ trọng NAV danh mục</p>
        </div>
      </div>

      {/* Bộ lọc lớp tài sản */}
      <div className="flex items-center gap-1 p-1 bg-[#EEF2FA] rounded-lg w-fit overflow-x-auto max-w-full">
        {(
          [
            { id: 'ALL', label: 'Tất cả tài sản' },
            { id: 'term_deposit', label: 'Tiền gửi kỳ hạn' },
            { id: 'bond', label: 'Trái phiếu' },
            { id: 'equity_fund', label: 'Quỹ mở & Cổ phiếu' },
            { id: 'capital_project', label: 'Góp vốn dự án' },
          ] as Array<{ id: 'ALL' | InvestmentAssetClass; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setClassFilter(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
              classFilter === tab.id ? 'bg-white text-[#0F1C3F] shadow-sm' : 'text-[#4B5563] hover:text-[#0F1C3F]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 2 Biểu đồ trực quan */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-5 bg-white rounded-xl border border-[#DFE6F7] p-5">
          <h2 className="text-sm font-semibold text-[#0F1C3F]">Cơ cấu phân bổ tài sản</h2>
          <p className="text-xs text-[#6B7280] mt-0.5">Tỷ trọng theo giá trị NAV hiện tại</p>
          <div className="h-[220px] w-full mt-3">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={allocationData}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={56}
                  outerRadius={88}
                  paddingAngle={2}
                >
                  {allocationData.map((entry) => (
                    <Cell key={entry.cls} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(v: unknown) => [formatVND(Number(v)), 'Giá trị NAV']}
                  contentStyle={{ borderRadius: 8, borderColor: '#DFE6F7', fontSize: 12 }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 space-y-2 border-t border-[#E5ECF8] pt-3">
            {allocationData.map((a) => (
              <div key={a.cls} className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 text-[#374151]">
                  <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: a.color }} />
                  {a.name}
                </span>
                <span className="font-mono tabular-nums font-medium text-[#0F1C3F]">
                  {formatVND(a.value, true)} ({a.pct}%)
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="lg:col-span-7 bg-white rounded-xl border border-[#DFE6F7] p-5">
          <h2 className="text-sm font-semibold text-[#0F1C3F]">So sánh Vốn gốc vs Giá trị NAV</h2>
          <p className="text-xs text-[#6B7280] mt-0.5">Hiệu quả tăng trưởng từng mã đầu tư (triệu VND)</p>
          <div className="h-[275px] w-full mt-3">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={positionComparisonData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5ECF8" vertical={false} />
                <XAxis dataKey="code" tick={{ fontSize: 11, fill: '#4B5563' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#4B5563' }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v}tr`} />
                <Tooltip
                  formatter={(v: unknown, name?: string | number) => [
                    `${new Intl.NumberFormat('vi-VN').format(Number(v))} tr ₫`,
                    name === 'vonGoc' ? 'Vốn gốc' : 'Giá trị NAV',
                  ]}
                  contentStyle={{ borderRadius: 8, borderColor: '#DFE6F7', fontSize: 12 }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} formatter={(v) => (v === 'vonGoc' ? 'Vốn gốc' : 'Giá trị NAV')} />
                <Bar dataKey="vonGoc" fill="#BECCF0" radius={[4, 4, 0, 0]} maxBarSize={32} />
                <Bar dataKey="giaTriNav" fill="#208D79" radius={[4, 4, 0, 0]} maxBarSize={32} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Bảng chi tiết Danh mục đầu tư */}
      <section className="bg-white rounded-xl border border-[#DFE6F7] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5ECF8]">
          <h2 className="text-sm font-semibold text-[#0F1C3F]">Chi tiết danh mục & Lịch đáo hạn</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-[#F6F8FC] border-b border-[#DFE6F7] text-xs text-[#4B5563]">
                <th className="px-4 py-3 text-left font-medium">Mã & Tên khoản đầu tư</th>
                <th className="px-4 py-3 text-left font-medium">Loại & Đối tác</th>
                <th className="px-4 py-3 text-right font-medium">Vốn gốc</th>
                <th className="px-4 py-3 text-right font-medium">Giá trị NAV</th>
                <th className="px-4 py-3 text-right font-medium">Lợi suất / Lãi</th>
                <th className="px-4 py-3 text-left font-medium">Giải ngân → Đáo hạn</th>
                {isAdmin && <th className="px-4 py-3 text-right font-medium">Thao tác</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5ECF8]">
              {paginatedInvestments.items.map((inv) => {
                const gain = inv.currentValue - inv.principalAmount;
                return (
                  <tr key={inv.id} className="hover:bg-[#EEFBF9]/40 transition-colors">
                    <td className="px-4 py-3 align-top">
                      <p className="font-mono text-xs font-semibold text-[#208D79]">
                        {inv.code} · {entityShortName(inv.entityId)}
                      </p>
                      <p className="font-medium text-[#0F1C3F] mt-0.5">{inv.name}</p>
                      {inv.note && <p className="text-xs text-[#6B7280] mt-0.5">{inv.note}</p>}
                    </td>
                    <td className="px-4 py-3 align-top text-xs">
                      <p className="font-medium text-[#111827]">{ASSET_LABELS[inv.assetClass]}</p>
                      <p className="text-[#6B7280] mt-0.5">{inv.institution}</p>
                    </td>
                    <td className="px-4 py-3 align-top text-right font-mono tabular-nums text-[#4B5563]">
                      {formatVND(inv.principalAmount)}
                    </td>
                    <td className="px-4 py-3 align-top text-right font-mono tabular-nums font-semibold text-[#0F1C3F]">
                      <p>{formatVND(inv.currentValue)}</p>
                      <p className={`text-xs ${gain >= 0 ? 'text-[#208D79]' : 'text-[#DC2626]'}`}>
                        {gain >= 0 ? '+' : ''}
                        {formatVND(gain, true)}
                      </p>
                    </td>
                    <td className="px-4 py-3 align-top text-right font-mono tabular-nums text-xs">
                      <p className="font-semibold text-[#142554]">{inv.expectedYieldPct}%/năm</p>
                      <p className="text-[#208D79] mt-0.5">Thực nhận: {formatVND(inv.realizedIncome, true)}</p>
                    </td>
                    <td className="px-4 py-3 align-top text-xs font-mono tabular-nums text-[#4B5563]">
                      <p>{formatDateVN(inv.startDate)}</p>
                      <p className="text-[#0F1C3F] mt-0.5">
                        → {inv.maturityDate ? formatDateVN(inv.maturityDate) : 'Mở (linh hoạt)'}
                      </p>
                      {inv.status !== 'active' && (
                        <p className="mt-0.5 font-sans font-medium text-[#D97706]">
                          {inv.status === 'matured' ? 'Đã đáo hạn' : 'Chờ giải ngân'}
                        </p>
                      )}
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                        {confirmDeleteId === inv.id ? (
                          <div className="inline-flex items-center gap-2 text-xs">
                            <button
                              type="button"
                              onClick={async () => {
                                await removeInvestment(inv.id);
                                setConfirmDeleteId(null);
                              }}
                              className="px-2 py-1 rounded bg-[#DC2626] text-white font-medium hover:bg-[#B91C1C] cursor-pointer"
                            >
                              Xóa
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-[#4B5563] hover:text-[#111827] cursor-pointer"
                            >
                              Hủy
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(inv)}
                              className="text-xs font-medium text-[#208D79] hover:text-[#176B5C] mr-3 cursor-pointer"
                            >
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(inv.id)}
                              aria-label="Xóa khoản đầu tư"
                              className="text-[#6B7280] hover:text-[#DC2626] align-middle cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5 inline" />
                            </button>
                          </>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <TablePagination
          page={paginatedInvestments.page}
          pageSize={paginatedInvestments.pageSize}
          totalItems={paginatedInvestments.totalItems}
          totalPages={paginatedInvestments.totalPages}
          startIndex={paginatedInvestments.startIndex}
          endIndex={paginatedInvestments.endIndex}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
        />
      </section>

      {/* Dòng tiền khác liên quan đến đầu tư từ Google Sheet */}
      {otherFinanceTx.length > 0 && (
        <section className="bg-white rounded-xl border border-[#DFE6F7] p-5">
          <h2 className="text-sm font-semibold text-[#0F1C3F]">
            Nhật ký Dòng tiền khác (Giải ngân & Thu lãi từ sổ giao dịch)
          </h2>
          <div className="mt-3 divide-y divide-[#E5ECF8]">
            {otherFinanceTx.map((tx) => (
              <div key={tx.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-mono text-[#0F1C3F] font-semibold">{formatDateVN(tx.date)}</span>
                  <span className="mx-2 text-[#9CA3AF]">·</span>
                  <span className="text-[#111827]">{tx.description}</span>
                </div>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    tx.direction === 'inflow' ? 'text-[#208D79]' : 'text-[#E7493E]'
                  }`}
                >
                  {tx.direction === 'inflow' ? '+' : '-'}
                  {formatVND(tx.amount)}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Modal thêm / sửa vị thế đầu tư (Admin) */}
      {showModal && (
        <div
          className="fixed inset-0 z-50 bg-[#0F1C3F]/55 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowModal(false)}
        >
          <div
            className="w-full max-w-lg bg-white rounded-xl border border-[#DFE6F7] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-[#DFE6F7] flex items-center justify-between">
              <h2 className="font-editorial text-lg font-semibold text-[#0F1C3F]">
                {editingId ? 'Cập nhật vị thế đầu tư' : 'Thêm vị thế đầu tư K Capital'}
              </h2>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1.5 rounded-lg text-[#4B5563] hover:bg-[#F6F8FC] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-6 space-y-4 text-xs">
              {formError && (
                <div className="p-3 rounded-lg bg-[#FEF2F2] text-[#DC2626] border border-[#E7493E]/30">
                  {formError}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Mã khoản *</label>
                  <input
                    type="text"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] font-mono focus:outline-none focus:border-[#208D79]"
                    required
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Pháp nhân *</label>
                  <select
                    value={entityId}
                    onChange={(e) => setEntityId(e.target.value)}
                    className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] bg-white focus:outline-none focus:border-[#208D79]"
                  >
                    {workspace.entities.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.shortName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium text-[#374151] mb-1">Tên khoản đầu tư *</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="VD: Chứng chỉ tiền gửi kỳ hạn 6 tháng Vietcombank"
                  className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] focus:outline-none focus:border-[#208D79]"
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Loại tài sản</label>
                  <select
                    value={assetClass}
                    onChange={(e) => setAssetClass(e.target.value as InvestmentAssetClass)}
                    className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] bg-white focus:outline-none focus:border-[#208D79]"
                  >
                    {Object.entries(ASSET_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Tổ chức / Ngân hàng</label>
                  <input
                    type="text"
                    value={institution}
                    onChange={(e) => setInstitution(e.target.value)}
                    placeholder="VD: Techcombank, TCBS"
                    className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] focus:outline-none focus:border-[#208D79]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Vốn gốc (VND) *</label>
                  <input
                    type="text"
                    value={principalText}
                    onChange={(e) => setPrincipalText(e.target.value)}
                    placeholder="1,000,000,000"
                    className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] font-mono focus:outline-none focus:border-[#208D79]"
                    required
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Giá trị NAV hiện tại (VND)</label>
                  <input
                    type="text"
                    value={currentValueText}
                    onChange={(e) => setCurrentValueText(e.target.value)}
                    placeholder="1,050,000,000"
                    className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] font-mono focus:outline-none focus:border-[#208D79]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Lãi thực nhận (VND)</label>
                  <input
                    type="text"
                    value={realizedText}
                    onChange={(e) => setRealizedText(e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] font-mono focus:outline-none focus:border-[#208D79]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Trạng thái vị thế</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as InvestmentRecord['status'])}
                    className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] bg-white focus:outline-none focus:border-[#208D79]"
                  >
                    <option value="active">Đang nắm giữ</option>
                    <option value="pending">Chờ giải ngân</option>
                    <option value="matured">Đã đáo hạn</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Lợi suất (%/năm)</label>
                  <input
                    type="text"
                    value={yieldText}
                    onChange={(e) => setYieldText(e.target.value)}
                    className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] font-mono focus:outline-none focus:border-[#208D79]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Ngày giải ngân *</label>
                  <input
                    type="text"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    placeholder="YYYY-MM-DD"
                    className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] font-mono focus:outline-none focus:border-[#208D79]"
                    required
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Đáo hạn (tùy chọn)</label>
                  <input
                    type="text"
                    value={maturityDate}
                    onChange={(e) => setMaturityDate(e.target.value)}
                    placeholder="YYYY-MM-DD"
                    className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] font-mono focus:outline-none focus:border-[#208D79]"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-[#374151] mb-1">Ghi chú</label>
                <input
                  type="text"
                  value={note}
                  maxLength={400}
                  onChange={(e) => setNote(e.target.value)}
                  className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] focus:outline-none focus:border-[#208D79]"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 rounded-[7px] border border-[#DFE6F7] text-[#4B5563] hover:bg-[#F6F8FC] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-[7px] bg-[#142554] hover:bg-[#1C3475] text-white font-medium disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Đang lưu...' : 'Lưu vị thế'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
