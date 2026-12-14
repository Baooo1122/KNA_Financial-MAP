import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, RotateCcw, Save } from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { DataCompletenessBanner } from '../components/DataCompletenessBanner.tsx';
import { useFinance } from '../context/FinanceContext.tsx';
import {
  compute13WeekForecast,
  computeCashBalanceBridge,
  computeContractSummary,
  computeExpenseMetrics,
  formatDateVN,
  formatVND,
  isActiveRecord,
  parseAndValidateCalendarDate,
  parseFinancialNumber,
} from '../domain/engine.ts';

export default function ForecastView() {
  const {
    workspace,
    contracts,
    expenses,
    bankAccounts,
    transactions,
    receiptAllocations,
    allocationAnalysis,
    entityFilter,
    referenceDateISO,
    currentUser,
    saveWorkspaceSettings,
    openArchiveView,
  } = useFinance();

  const isSingleEntity = entityFilter !== 'ALL';
  const selectedEntity = workspace.entities.find((e) => e.id === entityFilter);
  const canEditOpening = currentUser.role === 'admin' && !isSingleEntity;

  const [openingDateInput, setOpeningDateInput] = useState(workspace.openingBalanceDate);
  const [openingAmountInput, setOpeningAmountInput] = useState(
    String(workspace.openingBalanceAmount),
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Tham số mô phỏng What-if (chỉ mô phỏng trên giao diện, không thay đổi Google Sheet)
  const [overdueCollectionPct, setOverdueCollectionPct] = useState<number>(100);
  const [expenseShiftWeeks, setExpenseShiftWeeks] = useState<number>(0);

  useEffect(() => {
    setOpeningDateInput(workspace.openingBalanceDate);
    setOpeningAmountInput(String(workspace.openingBalanceAmount));
  }, [workspace.openingBalanceDate, workspace.openingBalanceAmount]);

  const cashbookOpeningTotal = useMemo(
    () => bankAccounts.reduce((s, a) => s + a.openingBalance, 0),
    [bankAccounts],
  );

  // Dự báo chuẩn (thực tế theo Sheet)
  const baselineForecast = useMemo(
    () =>
      compute13WeekForecast({
        openingBalanceAmount: workspace.openingBalanceAmount,
        openingBalanceDate: workspace.openingBalanceDate,
        startDateISO: referenceDateISO,
        entityFilter,
        contracts,
        expenses,
        transactions,
        receiptAllocations,
        allocationAnalysis,
        bankAccounts,
        referenceDateISO,
      }),
    [
      workspace.openingBalanceAmount,
      workspace.openingBalanceDate,
      referenceDateISO,
      entityFilter,
      contracts,
      expenses,
      transactions,
      receiptAllocations,
      allocationAnalysis,
      bankAccounts,
    ],
  );

  const cashBridge = useMemo(
    () =>
      computeCashBalanceBridge({
        openingBalanceAmount: workspace.openingBalanceAmount,
        openingBalanceDate: workspace.openingBalanceDate,
        referenceDateISO,
        entityFilter,
        bankAccounts,
        transactions,
      }),
    [
      workspace.openingBalanceAmount,
      workspace.openingBalanceDate,
      referenceDateISO,
      entityFilter,
      bankAccounts,
      transactions,
    ],
  );

  const isWhatIfActive = overdueCollectionPct !== 100 || expenseShiftWeeks !== 0;

  // Dự báo theo kịch bản What-if
  const scenarioForecast = useMemo(() => {
    if (!isWhatIfActive) return baselineForecast;
    return compute13WeekForecast({
      openingBalanceAmount: workspace.openingBalanceAmount,
      openingBalanceDate: workspace.openingBalanceDate,
      startDateISO: referenceDateISO,
      entityFilter,
      contracts,
      expenses,
      transactions,
      receiptAllocations,
      allocationAnalysis,
      bankAccounts,
      referenceDateISO,
      scenario: {
        overdueCollectionPct,
        expenseShiftWeeks,
      },
    });
  }, [
    isWhatIfActive,
    baselineForecast,
    workspace.openingBalanceAmount,
    workspace.openingBalanceDate,
    referenceDateISO,
    entityFilter,
    contracts,
    expenses,
    transactions,
    receiptAllocations,
    allocationAnalysis,
    bankAccounts,
    overdueCollectionPct,
    expenseShiftWeeks,
  ]);

  const chartData = useMemo(
    () =>
      scenarioForecast.buckets.map((b, idx) => ({
        label: b.label,
        thu: Math.round((b.actualInflow + b.forecastInflow) / 1_000_000),
        chi: Math.round((b.actualOutflow + b.forecastOutflow) / 1_000_000),
        soDuKichBan: Math.round(b.closingBalance / 1_000_000),
        soDuGoc: Math.round((baselineForecast.buckets[idx]?.closingBalance ?? b.closingBalance) / 1_000_000),
      })),
    [scenarioForecast.buckets, baselineForecast.buckets],
  );

  // Phần rà soát bên dưới dự báo (Khoản quá hạn cần dời lịch & Khoản chưa có ngày dự báo)
  const reviewQueue = useMemo(() => {
    const scopedContracts = contracts.filter(
      (c) => isActiveRecord(c) && (entityFilter === 'ALL' || c.entityId === entityFilter),
    );
    const scopedExpenses = expenses.filter(
      (e) => isActiveRecord(e) && (entityFilter === 'ALL' || e.entityId === entityFilter),
    );

    const overdueContracts: Array<{
      code: string;
      entityId: string;
      party: string;
      installmentCode: string;
      dueDate: string;
      amount: number;
      reason: 'overdue' | 'missing_date';
    }> = [];

    for (const c of scopedContracts) {
      const sum = computeContractSummary(
        c,
        transactions,
        referenceDateISO,
        receiptAllocations,
        allocationAnalysis,
      );
      for (const inst of sum.installmentStates) {
        if (inst.remaining <= 0) continue;
        if (inst.isOverdue) {
          overdueContracts.push({
            code: c.code,
            entityId: c.entityId,
            party: c.counterparty,
            installmentCode: inst.code,
            dueDate: inst.dueDate,
            amount: inst.remaining,
            reason: 'overdue',
          });
        } else if (!inst.dueDate) {
          overdueContracts.push({
            code: c.code,
            entityId: c.entityId,
            party: c.counterparty,
            installmentCode: inst.code,
            dueDate: '',
            amount: inst.remaining,
            reason: 'missing_date',
          });
        }
      }
    }

    const overdueExpenses = scopedExpenses
      .filter((e) => e.status !== 'rejected')
      .map((e) => ({ expense: e, metrics: computeExpenseMetrics(e, referenceDateISO) }))
      .filter(
        ({ expense, metrics }) =>
          metrics.isOverdue || (!expense.dueDate && metrics.remainingExpected > 0),
      );

    return { overdueContracts, overdueExpenses };
  }, [contracts, expenses, transactions, receiptAllocations, allocationAnalysis, entityFilter, referenceDateISO]);

  const handleFillFromCashbook = () => {
    // Điền vào biểu mẫu, KHÔNG tự lưu — người dùng phải bấm Lưu
    setOpeningAmountInput(String(cashbookOpeningTotal));
    setFormError(null);
    setFormSuccess('Đã điền tổng số dư sổ quỹ vào biểu mẫu. Hãy bấm "Lưu cấu hình" để áp dụng.');
  };

  const handleSaveOpeningBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const parsedDate = parseAndValidateCalendarDate(openingDateInput);
    if (!parsedDate) {
      setFormError('Ngày số dư đầu không hợp lệ (hỗ trợ YYYY-MM-DD hoặc DD/MM/YYYY).');
      return;
    }
    const parsedAmount = parseFinancialNumber(openingAmountInput);
    if (parsedAmount === null || parsedAmount < 0) {
      setFormError('Số dư đầu ngày không hợp lệ. Chỉ nhập chữ số và dấu phân cách hàng nghìn.');
      return;
    }

    setSaving(true);
    try {
      await saveWorkspaceSettings({
        ...workspace,
        openingBalanceDate: parsedDate,
        openingBalanceAmount: parsedAmount,
      });
      setFormSuccess('Đã lưu cấu hình số dư đầu ngày dự báo 13 tuần.');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Không thể lưu số dư đầu ngày.');
    } finally {
      setSaving(false);
    }
  };

  const endingBaseline = baselineForecast.buckets[12]?.closingBalance ?? 0;
  const endingScenario = scenarioForecast.buckets[12]?.closingBalance ?? 0;
  const scenarioDelta = endingScenario - endingBaseline;

  return (
    <div className="space-y-6">
      {/* Header Deep Navy */}
      <section className="rounded-xl bg-gradient-to-br from-[#0F1C3F] via-[#142554] to-[#1C3475] text-white p-6">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-2">
            <h1 className="font-editorial text-2xl sm:text-3xl font-semibold text-balance">
              Dự báo dòng tiền <span className="italic text-[#2FD0B2]">13 tuần</span>
            </h1>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#BECCF0]">
              <span>
                Kỳ dự báo: {formatDateVN(scenarioForecast.buckets[0]?.startDate)} →{' '}
                {formatDateVN(scenarioForecast.buckets[12]?.endDate)}
              </span>
              <span aria-hidden="true">·</span>
              <span>Ngày số dư đầu: {formatDateVN(scenarioForecast.effectiveOpeningDate)}</span>
              <span aria-hidden="true">·</span>
              <span>
                {isSingleEntity
                  ? `Pháp nhân: ${selectedEntity?.shortName || entityFilter}`
                  : 'Hợp nhất toàn KNA (loại trừ chuyển nội bộ khớp cặp)'}
              </span>
            </div>
          </div>

          <div className="text-left lg:text-right font-mono tabular-nums">
            <p className="text-xs text-[#BECCF0]">Số dư dự kiến cuối Tuần 13</p>
            <p className="text-2xl font-semibold text-[#2FD0B2] mt-0.5">
              {formatVND(endingScenario)}
            </p>
          </div>
        </div>
      </section>

      {/* Cảnh báo độ đầy đủ dữ liệu nguồn trước khi đọc số dự báo 13 tuần */}
      <DataCompletenessBanner compact />

      {/* 4 KPI Dự báo */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-[#DFE6F7] p-5">
          <p className="text-xs font-medium text-[#4B5563]">Số dư đầu Tuần 1</p>
          <p className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#0F1C3F]">
            {formatVND(scenarioForecast.buckets[0]?.openingBalance ?? 0, true)}
          </p>
          <p className="mt-1 text-xs text-[#6B7280]">Đã cộng biến động từ {formatDateVN(scenarioForecast.effectiveOpeningDate)}</p>
        </div>
        <div className="bg-white rounded-xl border border-[#DFE6F7] p-5">
          <p className="text-xs font-medium text-[#4B5563]">Dự kiến thu (13 tuần)</p>
          <p className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#208D79]">
            {formatVND(scenarioForecast.totalForecastInflow, true)}
          </p>
          <p className="mt-1 text-xs text-[#6B7280] font-mono tabular-nums">
            Thu dư tách riêng: {formatVND(scenarioForecast.totalContractOverpayment, true)}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-[#DFE6F7] p-5">
          <p className="text-xs font-medium text-[#4B5563]">Dự kiến chi (13 tuần)</p>
          <p className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#E7493E]">
            {formatVND(scenarioForecast.totalForecastOutflow, true)}
          </p>
          <p className="mt-1 text-xs text-[#6B7280]">Tính theo Còn dự kiến chi (Y)</p>
        </div>
        <div className="bg-white rounded-xl border border-[#DFE6F7] p-5">
          <p className="text-xs font-medium text-[#4B5563]">Chưa có ngày dự báo</p>
          <p className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-[#D97706]">
            {formatVND(scenarioForecast.unscheduledReceivableTotal, true)}
          </p>
          <p className="mt-1 text-xs text-[#6B7280] font-mono tabular-nums">
            Chi chưa có ngày: {formatVND(scenarioForecast.unscheduledExpenseTotal, true)}
          </p>
        </div>
      </div>

      {/* Cảnh báo vế thu chuyển nội bộ chưa có chứng từ */}
      {baselineForecast.excludedUnverifiedInternalInflow > 0 && (
        <section className="rounded-xl border border-[#DC2626]/30 bg-[#FEF2F2] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <p className="text-[#991B1B]">
            <strong>Loại trừ tiền nội bộ chưa có chứng từ:</strong>{' '}
            <span className="font-mono tabular-nums font-semibold">
              {formatVND(baselineForecast.excludedUnverifiedInternalInflow)}
            </span>{' '}
            thu chuyển nội bộ chưa xác nhận đối chiếu / thiếu mã sao kê không được tính là tiền đang khả dụng trong số dư dự báo.
          </p>
          <button
            type="button"
            onClick={() => openArchiveView({ subTab: 'reconciliation' })}
            className="font-semibold text-[#991B1B] hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            Kiểm tra đối chiếu
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </section>
      )}

      {/* Cầu nối số dư: Báo cáo tháng / Sổ quỹ ↔ Đầu Tuần 1 dự báo */}
      <section className="bg-white rounded-xl border border-[#DFE6F7] px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E5ECF8]">
          <div>
            <h2 className="text-sm font-semibold text-[#0F1C3F]">
              Cầu nối số dư đầu Tuần 1 (Báo cáo tháng ↔ Dự báo 13 tuần)
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Dùng chung quy tắc chuyển nội bộ thống nhất: cặp khớp đủ chứng từ được loại trừ, ngoại lệ/tiền đi đường tách riêng, vế chưa có chứng từ không cộng vào tiền khả dụng.
            </p>
          </div>
          <button
            type="button"
            onClick={() => openArchiveView({ subTab: 'reconciliation' })}
            className="text-xs font-medium text-[#208D79] hover:text-[#176B5C] inline-flex items-center gap-1 cursor-pointer"
          >
            Xem đối chiếu từng tài khoản
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3 text-xs font-mono tabular-nums">
          <div className="p-2.5 rounded-lg bg-[#F6F8FC] border border-[#E5ECF8]">
            <p className="font-sans text-[11px] text-[#6B7280]">Số dư đầu sổ quỹ</p>
            <p className="mt-1 font-semibold text-[#0F1C3F]">
              {formatVND(cashBridge.forecastBaseOpening, true)}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-[#F6F8FC] border border-[#E5ECF8]">
            <p className="font-sans text-[11px] text-[#6B7280]">Hoạt động thuần</p>
            <p
              className={`mt-1 font-semibold ${
                cashBridge.operatingNetInWindow >= 0 ? 'text-[#208D79]' : 'text-[#E7493E]'
              }`}
            >
              {cashBridge.operatingNetInWindow >= 0 ? '+' : ''}
              {formatVND(cashBridge.operatingNetInWindow, true)}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-[#F6F8FC] border border-[#E5ECF8]">
            <p className="font-sans text-[11px] text-[#6B7280]">Dòng tiền khác</p>
            <p
              className={`mt-1 font-semibold ${
                cashBridge.otherFinanceNetInWindow >= 0 ? 'text-[#142554]' : 'text-[#E7493E]'
              }`}
            >
              {cashBridge.otherFinanceNetInWindow >= 0 ? '+' : ''}
              {formatVND(cashBridge.otherFinanceNetInWindow, true)}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-[#F6F8FC] border border-[#E5ECF8]">
            <p className="font-sans text-[11px] text-[#6B7280]">CNB đã khớp (loại trừ)</p>
            <p className="mt-1 font-semibold text-[#208D79]">
              0 ₫{' '}
              <span className="font-normal text-[10px] text-[#6B7280]">
                ({formatVND(cashBridge.eliminatedMatchedInternalVolume, true)})
              </span>
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-[#F6F8FC] border border-[#E5ECF8]">
            <p className="font-sans text-[11px] text-[#6B7280]">Ngoại lệ CNB / Đang chuyển</p>
            <p
              className={`mt-1 font-semibold ${
                cashBridge.internalExceptionNetInWindow === 0 ? 'text-[#6B7280]' : 'text-[#D97706]'
              }`}
            >
              {cashBridge.internalExceptionNetInWindow > 0 ? '+' : ''}
              {formatVND(cashBridge.internalExceptionNetInWindow, true)}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-[#EEFBF9] border border-[#208D79]/30">
            <p className="font-sans text-[11px] text-[#176B5C] font-medium">= Đầu Tuần 1 dự báo</p>
            <p className="mt-1 font-semibold text-[#0F1C3F]">
              {formatVND(cashBridge.reconciledForecastOpeningCash, true)}
            </p>
          </div>
        </div>
      </section>

      {/* Biểu đồ kết hợp + Bộ mô phỏng kịch bản What-if */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-8 bg-white rounded-xl border border-[#DFE6F7] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-[#0F1C3F]">
                Lưu chuyển tiền tệ & Đường số dư 13 tuần
              </h2>
              <p className="text-xs text-[#6B7280]">Đơn vị: triệu VND</p>
            </div>
            {isWhatIfActive && (
              <span className="text-xs font-mono tabular-nums text-[#208D79] font-semibold">
                Chênh lệch kịch bản cuối T13: {scenarioDelta >= 0 ? '+' : ''}
                {formatVND(scenarioDelta, true)}
              </span>
            )}
          </div>
          <div className="h-[320px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5ECF8" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#4B5563' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#4B5563' }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v}tr`} />
                <Tooltip
                  formatter={(v: unknown, name?: string | number) => [
                    `${new Intl.NumberFormat('vi-VN').format(Number(v))} tr ₫`,
                    name === 'thu'
                      ? 'Tổng thu'
                      : name === 'chi'
                        ? 'Tổng chi'
                        : name === 'soDuKichBan'
                          ? isWhatIfActive
                            ? 'Số dư (Kịch bản)'
                            : 'Số dư cuối tuần'
                          : 'Số dư (Gốc)',
                  ]}
                  contentStyle={{ borderRadius: 8, borderColor: '#DFE6F7', fontSize: 12 }}
                />
                <Legend
                  wrapperStyle={{ fontSize: 12 }}
                  formatter={(v) =>
                    v === 'thu'
                      ? 'Thu (tr ₫)'
                      : v === 'chi'
                        ? 'Chi (tr ₫)'
                        : v === 'soDuKichBan'
                          ? isWhatIfActive
                            ? 'Số dư kịch bản'
                            : 'Số dư cuối tuần'
                          : 'Số dư gốc'
                  }
                />
                <Bar dataKey="thu" fill="#208D79" radius={[4, 4, 0, 0]} maxBarSize={22} />
                <Bar dataKey="chi" fill="#E7493E" radius={[4, 4, 0, 0]} maxBarSize={22} />
                {isWhatIfActive && (
                  <Line
                    type="monotone"
                    dataKey="soDuGoc"
                    stroke="#94A3B8"
                    strokeWidth={1.75}
                    strokeDasharray="4 4"
                    dot={false}
                  />
                )}
                <Line
                  type="monotone"
                  dataKey="soDuKichBan"
                  stroke="#142554"
                  strokeWidth={2.5}
                  dot={{ r: 3, fill: '#142554' }}
                  activeDot={{ r: 5, fill: '#2FD0B2', stroke: '#0F1C3F', strokeWidth: 2 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Cột phải: Mô phỏng What-if + Cấu hình số dư đầu */}
        <div className="lg:col-span-4 space-y-5">
          <section className="bg-white rounded-xl border border-[#DFE6F7] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#0F1C3F]">Mô phỏng kịch bản (What-if)</h2>
                <p className="text-xs text-[#6B7280] mt-0.5">Kiểm tra sức chịu đựng thanh khoản tạm thời</p>
              </div>
              {isWhatIfActive && (
                <button
                  type="button"
                  onClick={() => {
                    setOverdueCollectionPct(100);
                    setExpenseShiftWeeks(0);
                  }}
                  className="text-xs text-[#208D79] hover:text-[#176B5C] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Đặt lại
                </button>
              )}
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <div className="flex justify-between mb-1">
                  <label htmlFor="whatif-overdue" className="text-[#374151] font-medium">
                    Tỷ lệ thu hồi khoản quá hạn
                  </label>
                  <span className="font-mono font-semibold text-[#0F1C3F]">{overdueCollectionPct}%</span>
                </div>
                <input
                  id="whatif-overdue"
                  type="range"
                  min={0}
                  max={100}
                  step={10}
                  value={overdueCollectionPct}
                  onChange={(e) => setOverdueCollectionPct(Number(e.target.value))}
                  className="w-full accent-[#208D79]"
                />
              </div>

              <div>
                <div className="flex justify-between mb-1">
                  <label htmlFor="whatif-expense" className="text-[#374151] font-medium">
                    Giãn lịch chi dự kiến thêm
                  </label>
                  <span className="font-mono font-semibold text-[#0F1C3F]">+{expenseShiftWeeks} tuần</span>
                </div>
                <input
                  id="whatif-expense"
                  type="range"
                  min={0}
                  max={4}
                  step={1}
                  value={expenseShiftWeeks}
                  onChange={(e) => setExpenseShiftWeeks(Number(e.target.value))}
                  className="w-full accent-[#142554]"
                />
              </div>
            </div>
          </section>

          <section className="bg-white rounded-xl border border-[#DFE6F7] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#0F1C3F]">Số dư đầu ngày lập dự báo</h2>
            {isSingleEntity ? (
              <p className="text-xs text-[#4B5563] leading-relaxed">
                Đang lọc riêng pháp nhân <strong>{selectedEntity?.shortName}</strong>. Số dư đầu kỳ tự động lấy từ tổng số dư đầu của các tài khoản ngân hàng thuộc pháp nhân này (cấu hình chung đang khóa).
              </p>
            ) : (
              <form onSubmit={handleSaveOpeningBalance} className="space-y-3 text-xs">
                {formError && (
                  <p className="p-2.5 rounded-lg bg-[#FEF2F2] text-[#DC2626]">{formError}</p>
                )}
                {formSuccess && (
                  <p className="p-2.5 rounded-lg bg-[#EEFBF9] text-[#208D79]">{formSuccess}</p>
                )}
                <div>
                  <label className="block font-medium text-[#374151] mb-1">Ngày số dư đầu</label>
                  <input
                    type="text"
                    disabled={!canEditOpening}
                    value={openingDateInput}
                    onChange={(e) => setOpeningDateInput(e.target.value)}
                    className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] font-mono disabled:bg-[#F6F8FC] focus:outline-none focus:border-[#208D79]"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-medium text-[#374151]">Số dư đầu ngày (VND)</label>
                    {canEditOpening && (
                      <button
                        type="button"
                        onClick={handleFillFromCashbook}
                        className="text-[#208D79] hover:text-[#176B5C] font-medium cursor-pointer"
                      >
                        Điền từ sổ quỹ ({formatVND(cashbookOpeningTotal, true)})
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    disabled={!canEditOpening}
                    value={openingAmountInput}
                    onChange={(e) => setOpeningAmountInput(e.target.value)}
                    className="w-full px-3 py-2 border border-[#DFE6F7] rounded-[7px] font-mono disabled:bg-[#F6F8FC] focus:outline-none focus:border-[#208D79]"
                  />
                </div>
                {canEditOpening && (
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-[7px] bg-[#142554] hover:bg-[#1C3475] text-white font-medium disabled:opacity-60 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? 'Đang lưu...' : 'Lưu cấu hình số dư'}
                  </button>
                )}
              </form>
            )}
          </section>
        </div>
      </div>

      {/* Bảng chi tiết 13 tuần */}
      <section className="bg-white rounded-xl border border-[#DFE6F7] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5ECF8]">
          <h2 className="text-sm font-semibold text-[#0F1C3F]">Bảng chi tiết dòng tiền 13 tuần</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-[#F6F8FC] border-b border-[#DFE6F7] text-[#4B5563]">
                <th className="px-4 py-2.5 text-left font-medium">Tuần & Khoảng ngày</th>
                <th className="px-3 py-2.5 text-right font-medium">Số dư đầu</th>
                <th className="px-3 py-2.5 text-right font-medium">Thu thực / dự báo</th>
                <th className="px-3 py-2.5 text-right font-medium">Chi thực / dự báo</th>
                <th className="px-3 py-2.5 text-right font-medium">Lưu chuyển thuần</th>
                <th className="px-4 py-2.5 text-right font-medium">Số dư cuối tuần</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5ECF8] font-mono tabular-nums">
              {scenarioForecast.buckets.map((b) => (
                <tr key={b.weekIndex} className="hover:bg-[#EEFBF9]/40">
                  <td className="px-4 py-2.5 font-sans">
                    <span className="font-semibold text-[#0F1C3F]">{b.label}</span>
                    <span className="ml-2 text-[#6B7280] font-mono">
                      {formatDateVN(b.startDate)} – {formatDateVN(b.endDate)}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right text-[#4B5563]">
                    {formatVND(b.openingBalance, true)}
                  </td>
                  <td className="px-3 py-2.5 text-right text-[#208D79]">
                    {formatVND(b.actualInflow + b.forecastInflow, true)}
                  </td>
                  <td className="px-3 py-2.5 text-right text-[#E7493E]">
                    {formatVND(b.actualOutflow + b.forecastOutflow, true)}
                  </td>
                  <td className={`px-3 py-2.5 text-right font-semibold ${b.netFlow >= 0 ? 'text-[#208D79]' : 'text-[#DC2626]'}`}>
                    {b.netFlow >= 0 ? '+' : ''}
                    {formatVND(b.netFlow, true)}
                  </td>
                  <td className={`px-4 py-2.5 text-right font-semibold ${b.closingBalance < 0 ? 'text-[#DC2626]' : 'text-[#0F1C3F]'}`}>
                    {formatVND(b.closingBalance, true)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Phần rà soát bên dưới dự báo (đúng đặc tả KNA CSV) */}
      <section className="bg-white rounded-xl border border-[#DFE6F7] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-sm font-semibold text-[#0F1C3F]">
              Phần rà soát bên dưới dự báo — Khoản quá hạn & chưa có ngày cần dời lịch
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Cập nhật ngày dự kiến mới trên Google Sheet để dòng tiền tự phân bổ lại vào tuần tương ứng.
            </p>
          </div>
          <button
            type="button"
            onClick={() => openArchiveView({ subTab: 'contracts', onlyNeedsAttention: true })}
            className="text-xs font-medium text-[#208D79] hover:text-[#176B5C] inline-flex items-center gap-1 cursor-pointer"
          >
            Mở Lưu trữ sổ sách
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {reviewQueue.overdueContracts.length === 0 && reviewQueue.overdueExpenses.length === 0 ? (
          <p className="text-xs text-[#4B5563] py-4">Không có khoản quá hạn hay thiếu ngày cần dời lịch.</p>
        ) : (
          <div className="divide-y divide-[#E5ECF8] text-xs">
            {reviewQueue.overdueContracts.map((item) => (
              <div
                key={`${item.entityId}-${item.code}-${item.installmentCode}`}
                className="py-2.5 flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <span className="font-mono font-semibold text-[#0F1C3F]">
                    {item.code} ({item.installmentCode})
                  </span>
                  <span className="mx-2 text-[#9CA3AF]">·</span>
                  <span className="text-[#111827]">{item.party}</span>
                  <span className="mx-2 text-[#9CA3AF]">·</span>
                  <span className={item.reason === 'overdue' ? 'text-[#DC2626] font-medium' : 'text-[#D97706] font-medium'}>
                    {item.reason === 'overdue'
                      ? `Quá hạn từ ${formatDateVN(item.dueDate)}`
                      : 'Chưa có ngày dự báo'}
                  </span>
                </div>
                <span className="font-mono tabular-nums font-semibold text-[#0F1C3F]">
                  {formatVND(item.amount)}
                </span>
              </div>
            ))}
            {reviewQueue.overdueExpenses.map(({ expense, metrics }) => (
              <div key={expense.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono font-semibold text-[#0F1C3F]">{expense.code}</span>
                  <span className="mx-2 text-[#9CA3AF]">·</span>
                  <span className="text-[#111827]">{expense.vendor}</span>
                  <span className="mx-2 text-[#9CA3AF]">·</span>
                  <span className={metrics.isOverdue ? 'text-[#DC2626] font-medium' : 'text-[#D97706] font-medium'}>
                    {metrics.isOverdue
                      ? `Khoản chi quá hạn (${formatDateVN(expense.dueDate)})`
                      : 'Khoản chi chưa có ngày dự kiến'}
                  </span>
                </div>
                <span className="font-mono tabular-nums font-semibold text-[#E7493E]">
                  {formatVND(metrics.remainingExpected)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
