import React, { useId, useState } from 'react';
import { amber, blue, ChartFrame, Fill, ink, LegendItem, red, usePlotWidth } from './ChartKit.tsx';

export interface ForecastPoint {
  weekIndex: number;
  label: string;
  fullLabel: string;
  inflow: number;
  outflow: number;
  closingBalance: number;
  isLowest: boolean;
}

interface ForecastProps {
  data: ForecastPoint[];
  reserve: number;
  money: (n: number) => string;
  axis: (n: number) => string;
  onSelect: (week: number) => void;
}

export function ForecastChart(props: ForecastProps) {
  const { data, reserve, money } = props;
  if (!data.length) return <p>Chưa có dữ liệu dự báo.</p>;
  const below = data.filter(row => row.closingBalance < reserve).length;
  return <ChartFrame title="Dự báo dòng tiền 13 tuần" tools={<>
    <LegendItem color={ink}>Số dư cuối tuần</LegendItem>
    <LegendItem color={blue}>Dự thu</LegendItem>
    <LegendItem color={amber}>Dự chi</LegendItem>
    {reserve > 0 && <LegendItem line color={red}>Dự trữ {money(reserve)}</LegendItem>}
    {below > 0 && <strong className="kna-danger">{below} tuần {reserve > 0 ? 'dưới ngưỡng' : 'âm tiền'}</strong>}
  </>}>
    {(large, close) => <ForecastPlot {...props} large={large}
      onSelect={(week) => { if (large) close(); props.onSelect(week); }} />}
  </ChartFrame>;
}

function ForecastPlot({ data, reserve, money, axis, onSelect, large }: ForecastProps & { large: boolean }) {
  const id = useId();
  const [ref, width] = usePlotWidth();
  const [active, select] = useState<number | null>(null);
  const balances = data.map(p => p.closingBalance);
  if (reserve > 0) balances.push(reserve);
  const low = Math.min(...balances);
  const high = Math.max(...balances);
  const flows = data.flatMap(p => [p.inflow, p.outflow]);
  const minFlow = Math.min(0, ...flows);
  const maxFlow = Math.max(0, ...flows);
  const scale = Math.max(Math.abs(low), high);
  if (scale === 0 && !minFlow && !maxFlow) return <p className="kna-blank">Số dư, dự thu và dự chi đều bằng 0 trong kỳ.</p>;
  // Balance and weekly flows have very different magnitudes. Align by week, never stack them on one axis.
  const spread = Math.max(high - low, scale * .04, 1);
  const rough = spread / 3;
  const factor = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 2.5, 5, 10].find(n => n * factor >= rough) ?? 10) * factor;
  const min = Math.floor((low - spread * .08) / step) * step;
  const max = Math.ceil((high + spread * .08) / step) * step;
  const ticks = Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => min + i * step);
  const labels = ticks.map(axis);
  if (new Set(labels).size !== labels.length) ticks.forEach((n, i) => { labels[i] = money(n); });
  const small = width < 480, height = large ? 435 : small ? 274 : 285;
  const flowTop = Math.round(height * .65);
  const balanceEnd = flowTop - 46;
  const fy = (n: number) => flowTop + (maxFlow - n) * (height - flowTop - 28) / (maxFlow - minFlow || 1);
  const left = Math.max(42, ...labels.concat(axis(maxFlow), axis(minFlow)).map(v => 6.7 * v.length + 10));
  const band = (width - left - 4) / data.length;
  const bar = Math.max(2, Math.min(band * 0.29, 17));
  const x = (i: number) => left + band * (i + 0.5);
  const y = (n: number) => 14 + (max - n) * (balanceEnd - 14) / (max - min);
  const floor = Math.min(balanceEnd, Math.max(0, y(reserve)));
  const line = 'M' + data.map((row, i) => x(i) + ',' + y(row.closingBalance)).join(' L');
  const area = line + ' V' + balanceEnd + ' H' + x(0) + ' Z';
  const row = active === null ? null : data[active];
  return <div className="kna-plot" ref={ref} onPointerLeave={() => select(null)}>
    <svg width="100%" height={height} aria-hidden="true">
      <defs>
        <Fill id={id} color={blue} />
        <clipPath id={id + 'risk'}><rect x={left} y={floor} width={width} height={height} /></clipPath>
      </defs>
      {ticks.map((n, i) => <g key={i}>
        <line x1={left} x2={width} y1={y(n)} y2={y(n)} stroke={n ? '#E3EAF4' : '#B8C7DA'} strokeDasharray={n ? '3 4' : ''} />
        <text x={left - 7} y={y(n) + 4} textAnchor="end">{labels[i]}</text>
      </g>)}
      {min < reserve && <rect x={left} y={floor} width={width - left} height={y(min) - floor} fill="#FCE8E5" opacity=".55" />}
      <path d={area} fill={'url(#' + id + ')'} />
      <line x1={left} x2={width} y1={fy(0)} y2={fy(0)} stroke="#C6D5EA" />
      {[...new Set([maxFlow, minFlow])].map(n => <g key={n}>
        {n !== 0 && <line x1={left} x2={width} y1={fy(n)} y2={fy(n)} stroke="#E3EAF4" strokeDasharray="3 4" />}
        <text x={left - 7} y={fy(n) + 4} textAnchor="end">{axis(n)}</text>
      </g>)}
      <text x={left} y={flowTop - 10} style={{ fontWeight: 600 }}>Dự thu / Dự chi</text>
      {data.map((p, i) => <g key={p.weekIndex}>
        {active === i && <rect x={x(i) - band / 2} y={4} width={band} height={height - 32} rx="6" fill={ink} opacity=".06" />}
        {[p.inflow, p.outflow].map((v, j) => (
          <rect key={j} x={x(i) + (j ? 1 : -bar - 1)} y={Math.min(fy(v), fy(0))}
            height={Math.abs(fy(v) - fy(0))} width={bar} rx={Math.min(3, bar / 3)}
            fill={j ? amber : blue} opacity={active === i ? 1 : 0.75} />
        ))}
        {(!small || i % 2 === 0) && <text x={x(i)} y={height - 8} textAnchor="middle"
          style={{ fill: p.closingBalance < reserve ? red : ink, fontWeight: p.isLowest ? 750 : 500 }}>{p.label}</text>}
      </g>)}
      {reserve > 0 && <line x1={left} x2={width} y1={floor} y2={floor} stroke={red} strokeDasharray="5 4" />}
      <path d={line} stroke={ink} strokeWidth="3" strokeLinejoin="round" fill="none" />
      <path d={line} stroke={red} strokeWidth="3" strokeLinejoin="round" fill="none" clipPath={'url(#' + id + 'risk)'} />
      {data.map((p, i) => {
        const color = p.closingBalance < reserve ? red : ink;
        return <g key={p.weekIndex}>
          {p.isLowest && <text x={x(i)} y={y(p.closingBalance) + 21}
            textAnchor={i < 2 ? 'start' : i >= data.length - 2 ? 'end' : 'middle'}
            style={{ fontWeight: 700, fill: color }}>{'Đáy · ' + axis(p.closingBalance)}</text>}
          {p.isLowest && <circle cx={x(i)} cy={y(p.closingBalance)} r="10" fill={color} opacity=".16" />}
          <circle cx={x(i)} cy={y(p.closingBalance)} r={p.isLowest || active === i ? 5.5 : 3.5}
            fill={color} stroke="white" strokeWidth="1.7" />
        </g>;
      })}
    </svg>
    <div className="kna-hit" style={{ left, right: 4 }}>
      {data.map((p, i) => <button type="button" key={p.weekIndex}
        aria-label={p.fullLabel + ', số dư ' + money(p.closingBalance) + ', dự thu ' + money(p.inflow) + ', dự chi ' + money(p.outflow)}
        onPointerEnter={() => select(i)} onFocus={() => select(i)} onBlur={() => select(null)}
        onClick={() => onSelect(p.weekIndex)} />)}
    </div>
    {row && <div className="kna-flight" style={active! < data.length / 2 ? { right: 4 } : { left: 4 }}>
      <b>{row.fullLabel}</b>
      <span>Dự thu <strong>{money(row.inflow)}</strong></span>
      <span>Dự chi <strong>{money(row.outflow)}</strong></span>
      <span>Số dư cuối tuần <strong>{money(row.closingBalance)}</strong></span>
      {reserve > 0 && <span className={row.closingBalance < reserve ? 'kna-danger' : ''}>
        {row.closingBalance < reserve ? 'Thiếu so với dự trữ' : 'Trên mức dự trữ'}
        <strong>{money(Math.abs(row.closingBalance - reserve))}</strong>
      </span>}
    </div>}
  </div>;
}
