import React, { useMemo, useState } from 'react';
import { formatVND } from '../../domain/engine.ts';
import type { CashFlowBridgeStep } from '../../domain/financialOverview.ts';
import type { ComputedContractSummary } from '../../domain/types.ts';
import { amber, blue, ChartFrame, ink, LegendItem, percent, Switch, teal, usePlotWidth } from './ChartKit.tsx';
import { overdueConcentration } from './chartData.ts';

type Money = (value: number) => string;

export function CashBridge({ steps, money }: { steps: CashFlowBridgeStep[]; money: Money }) {
  const [selected, set] = useState(0);
  if (!steps.length) return <p className="kna-blank">Chưa đủ dữ liệu để vẽ biến động số dư.</p>;
  const active = steps[selected] ?? steps[0];
  return <ChartFrame title="Biến động dòng tiền" tools={<>
    <LegendItem color={ink}>Số dư</LegendItem>
    <LegendItem color={teal}>Tăng</LegendItem>
    <LegendItem color={amber}>Giảm</LegendItem>
  </>}>
    {large => <>
      <BridgePlot {...{ steps, money, selected, set, large }} />
      <div className="kna-readout" aria-live="polite">
        <b>{active.label} · {money(active.amount)}</b>
        <span>{active.detail}</span>
      </div>
    </>}
  </ChartFrame>;
}

function BridgePlot({ steps, selected, set, large, money }: {
  steps: CashFlowBridgeStep[]; selected: number; set: (i: number) => void; large: boolean; money: Money;
}) {
  const [ref, width] = usePlotWidth();
  const height = large ? 340 : 192, band = width / steps.length, bar = Math.min(band * .67, 88);
  const values = steps.flatMap(p => [p.base, p.base + p.delta]);
  const bottom = Math.min(0, ...values), top = Math.max(0, ...values);
  const y = (v: number) => 29 + (top - v) / (top - bottom || 1) * (height - 67);
  const labels = { opening: 'Đầu kỳ', operating: 'Kinh doanh', investing: 'Đầu tư', financing: 'Tài trợ', closing: 'Cuối kỳ' };
  return <div ref={ref} className="kna-plot">
    <svg width="100%" height={height} aria-hidden="true">
      <line x2={width} y1={y(0)} y2={y(0)} stroke="#CFD9EA" />
      {steps.map((p, i) => {
        const x = (i + 0.5) * band;
        const lo = y(p.base), hi = y(p.base + p.delta);
        const color = p.tone === 'balance' ? ink : p.tone === 'positive' ? teal : amber;
        const signed = p.tone !== 'balance' && p.amount > 0 ? '+' : '';
        const label = signed + money(p.amount);
        const compact = signed + formatVND(p.amount, true);
        const displayed = label.length * 7 < band ? label : compact;
        const level = p.tone === 'negative' ? lo : hi;
        return <g key={p.id}>
          {i < steps.length - 1 && <line x1={x} x2={x + band - bar / 2} y1={level} y2={level} stroke="#91A1BD" strokeDasharray="3 3" />}
          <rect x={x - bar / 2} y={Math.min(lo, hi)} width={bar} height={Math.max(1, Math.abs(hi - lo))}
            rx="4" fill={color} opacity={selected === i ? 1 : .85} />
          {displayed.length * 6.3 < band && <text x={x} y={Math.min(lo, hi) - 9} textAnchor="middle"
            style={{ fill: p.tone === 'negative' ? '#98450B' : color, fontWeight: 700 }}>{displayed}</text>}
          <text x={x} y={height - 9} textAnchor="middle" style={{ fontWeight: selected === i ? 700 : 500 }}>
            {p.id === 'operating' && band < 70 ? 'KD' : labels[p.id]}
          </text>
        </g>;
      })}
    </svg>
    <div className="kna-hit">{steps.map((s, i) => <button type="button" key={s.id}
      aria-label={s.label + ' ' + money(s.amount)} aria-pressed={i === selected}
      onFocus={() => set(i)} onPointerEnter={() => set(i)} onClick={() => set(i)} />)}</div>
  </div>;
}

export function ReceivableChart({ aging, summaries, cutoff, total, money }: {
  aging: { key: string; amount: number; label: string; count: number; color: string }[];
  summaries: ComputedContractSummary[]; cutoff: string; total: number; money: Money;
}) {
  const [mode, setMode] = useState<'age' | 'client'>('age');
  const [rank, select] = useState(0);
  const clients = useMemo(() => overdueConcentration(summaries, cutoff, total), [summaries, cutoff, total]);
  const max = Math.max(1, ...aging.map(b => b.amount));
  const selected = clients?.[rank] ?? clients?.[0];
  return <ChartFrame title="Tuổi công nợ phải thu" tools={
    <Switch label="Phân tích công nợ" value={mode} onChange={setMode}
      options={[[ 'age', 'Tuổi nợ' ], [ 'client', 'Khách quá hạn' ]]} />
  }>
    {large => mode === 'age' ? <div className="kna-ranks">
      {aging.map(b => <div key={b.key} title={b.label + ' · ' + formatVND(b.amount)}>
        <span>{b.label} <small>· {b.count} đợt</small></span>
        <b>{money(b.amount)}</b>
        <div className="kna-track"><i style={{ width: percentWidth(b.amount / max), background: b.color }} /></div>
      </div>)}
    </div> : !clients ? <p className="kna-blank">Chi tiết theo khách hàng chưa khớp số quá hạn. Hãy kiểm tra đối soát.</p>
    : !selected ? <p className="kna-blank">Không có khoản phải thu quá hạn.</p> : <>
      <div className="kna-caption"><LegendItem color={blue}>Từng khách</LegendItem>
        <LegendItem color={ink}>Tỷ trọng lũy kế</LegendItem></div>
      <Pareto clients={clients} rank={rank} select={select} large={large} money={money} />
      <div className="kna-readout" aria-live="polite">
        <b>{selected.label}</b>
        <span>{money(selected.amount)} · {selected.count} đợt · {percent(selected.share)} tổng quá hạn</span>
        <span>Lũy kế đến hạng {selected.rank} đạt {percent(selected.cumulative)}.</span>
        {clients.some(p => p.withoutCode) && <span>Khách thiếu mã được tách theo từng hợp đồng.</span>}
      </div>
    </>}
  </ChartFrame>;
}

function percentWidth(ratio: number) { return (100 * ratio) + '%'; }

function Pareto({ clients, rank, select, large, money }: {
  clients: NonNullable<ReturnType<typeof overdueConcentration>>; rank: number; select: (i: number) => void;
  large: boolean; money: Money;
}) {
  const h = large ? 280 : 132;
  const band = 100 / clients.length;
  return <div className="kna-scroll">
    <div className="kna-plot" style={{ minWidth: clients.length * 86 }}>
      <svg width="100%" height={h + 46} aria-hidden="true">
        {[0, .5, 1].map(t => <line key={t} x2="100%" y1={22 + h * t} y2={22 + h * t} stroke="#DDE5F1" strokeDasharray="4 4" />)}
        {clients.map((p, i) => <rect key={i} x={(i + .21) * band + '%'} width={band * .58 + '%'}
          y={22 + h * (1 - p.share / 100)} height={h * p.share / 100}
          fill={i === rank ? blue : '#9ED7F1'} rx="3" />)}
        {clients.map((p, i) => {
          const x = (i + .5) * band + '%', y = 22 + h * (1 - p.cumulative / 100);
          return <g key={i}>
            {i > 0 && <line x1={(i - .5) * band + '%'} y1={22 + h * (1 - clients[i - 1].cumulative / 100)}
              x2={x} y2={y} stroke={ink} strokeWidth={2} />}
            <circle cx={x} cy={y} r="4" fill={ink} stroke="white" />
            <text x={x} y={y - 9} textAnchor="middle">{percent(p.cumulative)}</text>
            <text x={x} y={h + 39} textAnchor="middle">{p.code && p.code.length <= 12 ? p.code : '#' + p.rank}</text>
          </g>;
        })}
      </svg>
      <div className="kna-hit">{clients.map((p, i) => <button type="button" key={i}
        aria-label={p.label + ' ' + money(p.amount) + ', lũy kế ' + percent(p.cumulative)}
        aria-pressed={i === rank} onFocus={() => select(i)} onPointerEnter={() => select(i)} onClick={() => select(i)} />)}</div>
    </div>
  </div>;
}
