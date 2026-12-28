import React, { useEffect, useId, useRef, useState } from 'react';
import { Expand, X } from 'lucide-react';
import { KNA_CHART_COLORS } from '../../design-system/chartTheme.ts';
import './charts.css';

export const { balance: ink, inflow: blue, accent: amber } = KNA_CHART_COLORS;
export const teal = '#097F76', red = '#C34650';
export const series = [ink, blue, teal, '#7861BC', amber, '#8797AF'];
export const percent = (n: number) => n.toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + '%';

export function ChartFrame({ title, tools, children }: {
  title: string;
  tools?: React.ReactNode;
  children: (large: boolean, close: () => void) => React.ReactNode;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [large, setLarge] = useState(false);
  const close = () => modal.current?.close();
  const contents = (
    <>
      <div className="kna-viz-tools">
        {tools}
        {large ? (
          <button type="button" aria-label="Đóng biểu đồ" onClick={close}><X size={17} /></button>
        ) : (
          <button ref={trigger} type="button" title="Phóng to" aria-label={'Phóng to ' + title}
            onClick={() => { setLarge(true); modal.current?.showModal(); }}><Expand size={15} /></button>
        )}
      </div>
      {children(large, close)}
    </>
  );
  return (
    <div className="kna-viz">
      {!large && contents}
      <dialog ref={modal} aria-label={title} onClose={() => {
        setLarge(false);
        requestAnimationFrame(() => {
          if (document.activeElement === document.body) trigger.current?.focus({ preventScroll: true });
        });
      }}>
        {large && <><h3>{title}</h3>{contents}</>}
      </dialog>
    </div>
  );
}

export function Switch<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return <div role="group" aria-label={label} className="kna-switch">
    {options.map(([key, name]) => <button key={key} type="button" aria-pressed={value === key}
      onClick={() => onChange(key)}>{name}</button>)}
  </div>;
}

export function LegendItem({ color, children, line = false }: {
  color: string; children: React.ReactNode; line?: boolean;
}) {
  return <span className="kna-legend">
    <i style={line ? { borderTop: '2px dashed ' + color, width: 16, height: 0 } : { background: color }} />
    {children}
  </span>;
}

// Measure in CSS pixels, so narrow screens keep full-size labels and touch targets.
export function usePlotWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, set] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const w = Math.floor(entry.contentRect.width);
      if (w > 0) set(w);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export function Fill({ id, color, opacity = 0.22 }: { id: string; color: string; opacity?: number }) {
  return <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stopColor={color} stopOpacity={opacity} />
    <stop offset="1" stopColor={color} stopOpacity={0.015} />
  </linearGradient>;
}

export function Sparkline({ values, color = blue, label }: {
  values: number[]; color?: string; label: string;
}) {
  const gradient = useId();
  if (values.length < 3 || !values.every(Number.isFinite)) return null;
  const low = Math.min(...values), high = Math.max(...values);
  const points = values.map((value, i) => [
    3 + 86 * i / (values.length - 1), high === low ? 15 : 26 - 22 * (value - low) / (high - low),
  ]);
  const path = 'M' + points.map(p => p.join(',')).join(' L');
  return <svg className="kna-spark" viewBox="0 0 93 32" role="img" aria-label={label}>
    <defs><Fill id={gradient} color={color} /></defs>
    <path d={path + ' V32 H3 Z'} fill={'url(#' + gradient + ')'} />
    <path d={path} stroke={color} strokeWidth="2" fill="none" strokeLinejoin="round" />
    <circle cx="89" cy={points.at(-1)![1]} r="3" fill={color} />
  </svg>;
}
