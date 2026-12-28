import React, { useMemo, useState } from 'react';
import { formatDateVN, formatVND } from '../../domain/engine.ts';
import type { TransactionAllocationSummary, TransactionRecord } from '../../domain/types.ts';
import type { CeoActualVsPlanPoint } from '../../domain/ceoReportEngine.ts';
import { ChartFrame, LegendItem, percent, series, Switch, usePlotWidth } from './ChartKit.tsx';
import { calendarLayout, type CashMonth, operatingHistory } from './chartData.ts';

type Mode = 'plan' | 'calendar' | 'mix';

export function CashExplorer({ data, transactions, allocations, entity, children }: {
  data: CeoActualVsPlanPoint[];
  transactions: TransactionRecord[];
  allocations: TransactionAllocationSummary[];
  entity: string;
  children: React.ReactNode;
}) {
  const [mode, setMode] = useState<Mode>('plan');
  const [month, choose] = useState('');
  const history = useMemo(() => mode === 'plan' ? null :
    operatingHistory(data.map(p => p.monthKey), transactions, allocations, entity),
    [mode, data, transactions, allocations, entity]);
  const key = history?.has(month) ? month : data.at(-1)?.monthKey;
  const current = key && history?.get(key);
  if (!data.length) return <p className="kna-blank">Chưa có kỳ báo cáo.</p>;
  return <ChartFrame title="Thu chi hoạt động" tools={<>
    <Switch value={mode} onChange={setMode} label="Góc xem thu chi"
      options={[[ 'plan', 'So kế hoạch' ], [ 'calendar', 'Lịch thu chi' ], [ 'mix', 'Nguồn thực thu' ]]} />
    {mode !== 'plan' && <select aria-label="Tháng xem chi tiết" value={key} onChange={e => choose(e.target.value)}>
      {data.map(m => <option key={m.monthKey} value={m.monthKey}>{m.monthKey.split('-').reverse().join('/')}</option>)}
    </select>}
  </>}>
    {large => mode === 'plan' ? <div style={{ height: large ? '56vh' : 290 }}>{children}</div>
      : current && mode === 'calendar' ? <CashCalendar key={key} month={current} monthKey={key!} />
      : history && <ReceiptRibbon history={history} selected={key!} choose={choose} large={large} />}
  </ChartFrame>;
}

function CashCalendar({ month, monthKey }: { month: CashMonth; monthKey: string }) {
  const [metric, setMetric] = useState<'in' | 'out' | 'net'>('net');
  const [date, choose] = useState('');
  const days = Array.from(month.days.values()).sort((a, b) => Math.abs(b[metric]) - Math.abs(a[metric]));
  const max = Math.abs(days[0]?.[metric] ?? 0);
  const active = month.days.get(date) ?? days[0];
  return <>
    <div className="kna-caption">
      <Switch label="Chỉ tiêu lịch" value={metric} onChange={setMetric}
        options={[[ 'in', 'Thực thu' ], [ 'out', 'Thực chi' ], [ 'net', 'Ròng' ]]} />
      <span>Màu đậm hơn khi số tiền lớn hơn · Ô trống chưa có giao dịch</span>
    </div>
    <div className="kna-calendar">
      {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map(d => <b key={d}>{d}</b>)}
      {calendarLayout(monthKey).map(({ date, day, column }) => {
        const item = month.days.get(date);
        const value = item?.[metric];
        const ratio = max && value ? Math.sqrt(Math.abs(value) / max) : 0;
        const rgb = metric === 'out' || (value ?? 0) < 0 ? '181,69,36' : '9,117,115';
        return <button key={date} type="button" disabled={!item}
          aria-pressed={active?.date === date} onClick={() => choose(date)}
          aria-label={formatDateVN(date) + (value == null ? ' chưa có giao dịch' : ' ' + formatVND(value))}
          style={{ gridColumn: column, background: !value ? undefined : 'rgba(' + rgb + ',' + (.12 + .88 * ratio) + ')',
            color: ratio >= .6 ? 'white' : undefined }}>
          {day}<strong>{value == null ? '' : formatVND(value, true)}</strong>
        </button>;
      })}
    </div>
    <div className="kna-readout" aria-live="polite">{active ? <>
      <b>{formatDateVN(active.date)} · {active.count} giao dịch</b>
      <span>Thực thu {formatVND(active.in)} · Thực chi {formatVND(active.out)} · Ròng {formatVND(active.net)}</span>
    </> : 'Tháng này chưa có giao dịch hoạt động.'}</div>
  </>;
}

function ReceiptRibbon({ history, selected, choose, large }: {
  history: Map<string, CashMonth>; selected: string; choose: (key: string) => void; large: boolean;
}) {
  const [ref, width] = usePlotWidth();
  const totals = new Map<string, number>();
  for (const month of history.values()) {
    if (month.hasNegative) return <p className="kna-blank">Có điều chỉnh thu âm trong kỳ. Xem số tiền theo ngày ở Lịch thu chi.</p>;
    for (const [label, amount] of month.groups) {
      if (amount > 0) totals.set(label, (totals.get(label) ?? 0) + amount);
    }
  }
  if (!totals.size) return <p className="kna-blank">Chưa có khoản thực thu hoạt động trong kỳ.</p>;
  // Width of each band represents the share of that month's receipts. Leave gaps across empty months.
  const names = [...totals.keys()].sort((a, b) => totals.get(b)! - totals.get(a)!);
  const exceptions = ['Chưa ghép', 'Chờ đối soát', 'Chưa phân nhóm'];
  const groups = names.filter(name => !exceptions.includes(name));
  const labels = groups.length <= 6 ? groups : [...groups.slice(0, 5), 'Nhóm khác (' + (groups.length - 5) + ')'];
  labels.push(...exceptions.filter(name => totals.has(name)));
  const colors = labels.map((label, i) => {
    const special = exceptions.indexOf(label);
    return special < 0 ? series[i] : ['#637287', '#B24752', '#8C6A4B'][special];
  });
  const height = large ? 345 : 208, band = width / history.size, bar = Math.min(48, band * .53);
  const months = Array.from(history, ([key, month], i) => {
    const amounts = labels.map((name, j) => j === 5 && groups.length > 6
      ? groups.slice(5).reduce((n, k) => n + (month.groups.get(k) ?? 0), 0)
      : month.groups.get(name) ?? 0);
    const total = amounts.reduce((a, b) => a + b, 0);
    let offset = 0;
    const bands = amounts.map((value, j) => ({ value, j })).sort((a, b) => b.value - a.value).map(({ value, j }) => {
      const y = offset, h = total ? value / total * height : 0;
      offset += h;
      return { y, h, j, value };
    });
    return { key, x: (i + .5) * band, total, bands };
  });
  const current = months.find(m => m.key === selected)!;
  return <>
    <p className="kna-caption">Tỷ trọng thực thu theo nhóm dịch vụ · {months.filter(m => m.total > 0).length}/{months.length} tháng có khoản thu. Chọn tháng để xem số tiền.</p>
    <div className="kna-plot" ref={ref}>
      <svg width="100%" height={height + 32} aria-hidden="true">
        {months.map((m, i) => <g key={m.key}>
          {m.bands.map(({ j, y, h }) => {
            if (!h) return null;
            const next = months[i + 1]?.bands.find(b => b.j === j);
            const a = m.x + bar / 2, b = a + band - bar, c = (a + b) / 2;
            return <g key={j}>
              {next && next.h > 0 && <path opacity=".25" fill={colors[j]}
                d={`M${a},${y} C${c},${y} ${c},${next.y} ${b},${next.y} v${next.h} C${c},${next.y + next.h} ${c},${y + h} ${a},${y + h} Z`} />}
              <rect x={m.x - bar / 2} y={y} width={bar} height={h} rx={Math.min(h / 2, 3)}
                fill={colors[j]} opacity={m.key === selected ? 1 : .8} />
            </g>;
          })}
          {(!m.total) && <line x1={m.x} x2={m.x} y2={height} stroke="#DAE4EF" strokeDasharray="4 5" />}
          <text x={m.x} y={height + 19} textAnchor="middle" style={{ fontWeight: m.key === selected ? 800 : 400 }}>
            {band < 54 ? m.key.slice(5) : m.key.slice(5) + '/' + m.key.slice(2, 4)}
          </text>
        </g>)}
      </svg>
      <div className="kna-hit">{months.map(m => <button type="button" key={m.key}
        aria-label={m.key + ', thực thu ' + formatVND(m.total)} aria-pressed={m.key === selected}
        onClick={() => choose(m.key)} />)}</div>
    </div>
    <div className="kna-caption" aria-live="polite">
      <strong>{current.key} · {formatVND(current.total)}</strong>
      {current.bands.map(({ j, value }) => <LegendItem key={j} color={colors[j]}>{labels[j]} · {formatVND(value, true)}
        {current.total ? ' (' + percent(value * 100 / current.total) + ')' : ''}</LegendItem>)}
    </div>
  </>;
}
