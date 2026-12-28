import React, { useState } from 'react';
import { ResponsiveContainer, Treemap } from 'recharts';
import { formatDateVN, formatVND } from '../../domain/engine.ts';
import type { StockPortfolioAnalytics } from '../../domain/stockPortfolioEngine.ts';
import { ChartFrame, ink, LegendItem, percent, red, teal } from './ChartKit.tsx';
import { pricedHoldings } from './chartData.ts';

type Tile = ReturnType<typeof pricedHoldings>[number];
const signed = (n: number) => (n > 0 ? '+' : '') + formatVND(n, true);
const performance = (p: number | null) => p == null ? 'Chưa có tỷ suất' : (p > 0 ? '+' : '') + percent(p);
const tone = (v: number | null) => !v ? '#64748B' : v > 0 ? teal : red;

function StockTile({ node, selected, pick }: {
  node: { x: number; y: number; width: number; height: number; depth: number; name: string } & Partial<Tile>;
  selected: boolean;
  pick: (name: string) => void;
}) {
  const { x, y, width, height, name, depth } = node;
  if (!depth || width <= 3 || height <= 3) return null;
  const p = node.percent ?? null;
  const detail = width >= 82 && height >= 60;
  return <g onClick={() => pick(name)} style={{ cursor: 'pointer' }}>
    <rect x={x + 1.5} y={y + 1.5} width={width - 3} height={height - 3}
      rx={Math.min(7, width / 5, height / 5)} fill={tone(p)} stroke={selected ? ink : '#fff'} strokeWidth={selected ? 2.5 : 1} />
    <title>{name} · {performance(p)} · {percent(node.weight ?? 0)}</title>
    {width >= Math.max(40, name.length * 10 + 8) && height > 25 &&
      <text x={x + width / 2} y={y + height / 2 + (detail ? -5 : 5)} textAnchor="middle"
        fill="white" fontSize={width > 95 ? 17 : 13} fontWeight={700}>{name}</text>}
    {detail && p != null && <text x={x + width / 2} y={y + height / 2 + 16}
      textAnchor="middle" fill="white" fontSize="13">{performance(p)}</text>}
  </g>;
}

export function StockCharts({ portfolio }: { portfolio: StockPortfolioAnalytics }) {
  const [ticker, pick] = useState('');
  const nodes = pricedHoldings(portfolio.holdings);
  const rows = portfolio.pnlContribution;
  const selected = rows.find(p => p.ticker === ticker) ?? rows.find(p => p.ticker === nodes[0]?.name) ?? rows[0];
  const active = nodes.find(p => p.name === selected?.ticker);
  const missing = new Set(portfolio.missingPriceTickers);
  const max = Math.max(1, ...rows.map(p => Math.abs(p.totalPnL)));
  return <>
    <article className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-3 min-w-0">
      <h2 className="text-base font-semibold text-[#232B78]">Đóng góp lãi / lỗ từng mã cổ phiếu</h2>
      <p className="text-xs text-[#475569]">Chọn mã để xem lãi đã chốt, chưa chốt và cổ tức tiền mặt.</p>
      {!selected ? <p className="kna-blank">Chưa có giao dịch cổ phiếu.</p> :
        <ChartFrame title="Đóng góp theo mã" tools={<>
          <LegendItem color={red}>Lỗ</LegendItem><LegendItem color={teal}>Lãi</LegendItem>
        </>}>
          {large => <>
            <div className="kna-pnl" style={{ maxHeight: large ? '53vh' : 258 }}>
              {rows.map(p => <button type="button" key={p.ticker} aria-pressed={selected.ticker === p.ticker}
                onClick={() => pick(p.ticker)} title={p.ticker + ' · ' + formatVND(p.totalPnL)}>
                <b>{p.ticker}</b>
                <span><i style={{ [p.totalPnL < 0 ? 'right' : 'left']: '50%',
                  width: 50 * Math.abs(p.totalPnL) / max + '%', background: tone(p.totalPnL) }} /></span>
                <strong style={{ color: tone(p.totalPnL) }}>{signed(p.totalPnL)}{missing.has(p.ticker) && '*'}</strong>
              </button>)}
            </div>
            <div className="kna-readout" aria-live="polite">
              <b>{selected.ticker} · {formatVND(selected.totalPnL)}</b>
              <span>Đã chốt {signed(selected.realizedPnL)} · Chưa chốt {missing.has(selected.ticker) ? 'chưa có giá' : signed(selected.unrealizedPnL)}
                {' · '}Cổ tức {signed(selected.dividends)}</span>
            </div>
            {missing.size > 0 && <p className="kna-caption">* Thiếu giá đóng cửa. Chỉ gồm lãi đã chốt và cổ tức.</p>}
          </>}
        </ChartFrame>}
    </article>
    <article className="bg-white rounded-xl border border-[#DCE2F2] p-5 space-y-3 min-w-0">
      <h2 className="text-base font-semibold text-[#232B78]">Tỷ trọng và hiệu suất cổ phiếu</h2>
      <p className="text-xs text-[#475569]">Ô càng lớn, giá trị thị trường càng cao. Màu thể hiện lãi/lỗ chưa chốt.</p>
      {nodes.length === 0 ? <p className="kna-blank">Chưa có vị thế với giá trị thị trường dương.</p> :
        <ChartFrame title="Tỷ trọng và hiệu suất cổ phiếu" tools={<>
          <LegendItem color={teal}>Lãi</LegendItem><LegendItem color={red}>Lỗ</LegendItem>
          <LegendItem color="#64748B">Hòa vốn / thiếu tỷ suất</LegendItem>
          <select aria-label="Xem cổ phiếu" value={active?.name ?? ''} onChange={e => pick(e.target.value)}>
            {!active && <option value="" disabled>Chọn mã</option>}
            {nodes.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
          </select>
        </>}>
          {large => <>
            <div style={{ height: large ? '50vh' : 236 }}>
              <ResponsiveContainer width="100%" height="100%">
                <Treemap data={nodes} dataKey="size" nameKey="name" aspectRatio={1.35} isAnimationActive={false}
                  content={node => <StockTile node={node} selected={active?.name === node.name} pick={pick} />} />
              </ResponsiveContainer>
            </div>
            <div className="kna-readout" aria-live="polite">
              {active ? <>
                <b>{active.name} · {formatVND(active.size)} · {percent(active.weight)} tỷ trọng</b>
                <span>{active.sector} · {performance(active.percent)} · Giá ngày {formatDateVN(active.date)}</span>
              </> : <span>Mã đang chọn chưa có thị giá hoặc đã chốt hết.</span>}
            </div>
          </>}
        </ChartFrame>}
      {missing.size > 0 && <p className="kna-caption">Chưa tính các mã thiếu giá trong biểu đồ tỷ trọng · {[...missing].join(', ')}</p>}
    </article>
  </>;
}
