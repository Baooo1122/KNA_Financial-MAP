import React, { useMemo, useState } from 'react';
import { formatVND } from '../../domain/engine.ts';
import type { AdminProjectControlRow } from '../../domain/projectManagement.ts';
import type { ContractRecord } from '../../domain/types.ts';
import { ChartFrame, LegendItem, percent, red, teal, amber, usePlotWidth } from './ChartKit.tsx';
import { overdueDays } from './chartData.ts';

type Point = { id: string; row: AdminProjectControlRow; days: number; color: string };

export function ProjectExposure({ rows, contracts, reference, open }: {
  rows: AdminProjectControlRow[]; contracts: ContractRecord[]; reference: string; open: (id: string) => void;
}) {
  const [selected, pick] = useState('');
  const { points, missing } = useMemo(() => {
    const points: Point[] = [];
    let missing = 0;
    const byId = new Map(contracts.map(c => [c.id, c]));
    for (const row of rows) {
      if (row.impactedAmount <= 0) continue;
      const inst = byId.get(row.contractId)?.installments.find(i => i.code === row.installmentCode);
      const days = overdueDays(reference, inst?.dueDate);
      if (days === null || !Number.isFinite(row.workProgressPct)) { missing++; continue; }
      points.push({ id: JSON.stringify([row.projectId, row.installmentCode]), row, days,
        color: days > 0 ? red : row.handlingStatus === 'on_track' ? teal : amber });
    }
    points.sort((a, b) => b.row.impactedAmount - a.row.impactedAmount);
    return { points, missing };
  }, [rows, contracts, reference]);
  const current = points.find(p => p.id === selected) ?? points[0];
  if (!current && !missing) return null;
  return <article className="bg-white border border-[#DCE2F2] rounded-xl p-5 space-y-3 min-w-0">
    <h2 className="text-base font-semibold text-[#232B78]">Tiến độ công việc và rủi ro thu tiền</h2>
    <p className="text-xs text-[#475569]">Mỗi vòng tròn là một đợt thu. Diện tích theo số tiền còn phải thu, số ngày quá hạn theo hạn gốc.</p>
    {current && <ChartFrame title="Tiến độ và rủi ro thu tiền" tools={<>
      <LegendItem color={teal}>Trong hạn</LegendItem>
      <LegendItem color={amber}>Cần theo dõi</LegendItem>
      <LegendItem color={red}>Quá hạn</LegendItem>
      <select value={current.id} aria-label="Chọn đợt thu" onChange={e => pick(e.target.value)}>
        {points.map(p => <option key={p.id} value={p.id}>{p.row.contractCode} · {p.row.installmentCode}</option>)}
      </select>
    </>}>
      {(large, close) => <div className="kna-exposure">
        <BubblePlot {...{ points, current, pick, large }} />
        <div className="kna-readout" aria-live="polite">
          <b>{current.row.customerName}</b>
          <span>{current.row.contractCode} · {current.row.milestoneOrInstallment}</span>
          <strong style={{ color: current.color }}>{formatVND(current.row.impactedAmount)}</strong>
          <span>{percent(current.row.workProgressPct)} tiến độ · {current.days ? 'Quá hạn ' + current.days + ' ngày' : 'Trong hạn'}</span>
          <span>{current.row.handlingLabel} · {current.row.leadName}</span>
          <button type="button" onClick={() => { if (large) close(); open(current.row.projectId); }}>Xem lịch thu →</button>
        </div>
      </div>}
    </ChartFrame>}
    {missing > 0 && <p className="kna-caption">{missing} đợt thiếu hạn gốc hoặc tiến độ. Xem bảng chi tiết bên dưới.</p>}
  </article>;
}

function BubblePlot({ points, current, pick, large }: {
  points: Point[]; current: Point; pick: (id: string) => void; large: boolean;
}) {
  const [ref, width] = usePlotWidth();
  const h = large ? 355 : 215, radius = width < 410 ? 16 : 22;
  const max = Math.ceil(Math.max(...points.map(p => p.days), 4) / 4) * 4;
  const x = (pct: number) => 36 + radius + (width - 44 - 2 * radius) * pct / 100;
  const y = (days: number) => h - radius - 32 - (h - 52 - 2 * radius) * days / max;
  return <div className="kna-plot" ref={ref}>
    <svg width="100%" height={h} aria-label="Tiến độ theo phần trăm và số ngày quá hạn">
      {[0, 25, 50, 75, 100].map(t => <g key={t}>
        <line x1={x(t)} x2={x(t)} y1={y(max)} y2={y(0)} stroke="#E1E9F5" />
        <line x1={x(0)} x2={x(100)} y1={y(max * t / 100)} y2={y(max * t / 100)} stroke="#E1E9F5" strokeDasharray="4 4" />
        <text x={x(t)} y={h - 7} textAnchor="middle">{t}%</text>
        <text x="30" y={y(max * t / 100) + 4} textAnchor="end">{max * t / 100}</text>
      </g>)}
      <text x="3" y="12">Ngày quá hạn</text>
      {points.map(p => <circle key={p.id} cx={x(p.row.workProgressPct)} cy={y(p.days)}
        r={radius * Math.sqrt(p.row.impactedAmount / points[0].row.impactedAmount)} stroke={p.color} strokeWidth={p === current ? 2.5 : 1}
        fill={p.color} fillOpacity={p === current ? .85 : .34} style={{ cursor: 'pointer' }} onClick={() => pick(p.id)}>
        <title>{p.row.contractCode} · {p.row.installmentCode} · {formatVND(p.row.impactedAmount)}</title>
      </circle>)}
    </svg>
  </div>;
}
