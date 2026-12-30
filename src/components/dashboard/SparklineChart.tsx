import React from 'react';
import { TelemetryPoint } from '../../sim/types';

export interface SparklineChartProps {
  data: TelemetryPoint[];
  accessor: (p: TelemetryPoint) => number;
  stroke: string;
  fillId: string;
  label: string;
  unit: string;
}

export const SparklineChart: React.FC<SparklineChartProps> = ({
  data,
  accessor,
  stroke,
  fillId,
  label,
  unit,
}) => {
  const vals = data.map(accessor);
  const latest = vals[vals.length - 1] ?? 0;
  const minV = Math.min(...vals, latest) * 0.88;
  const maxV = Math.max(...vals, latest + 1) * 1.08;
  const w = 280;
  const h = 76;

  const points = vals.map((v, idx) => {
    const x = vals.length > 1 ? (idx / (vals.length - 1)) * w : w;
    const norm = maxV > minV ? (v - minV) / (maxV - minV) : 0.5;
    const y = h - 8 - norm * (h - 16);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const linePath = points.length > 0 ? `M ${points.join(' L ')}` : '';
  const areaPath = points.length > 1 ? `${linePath} L ${w},${h} L 0,${h} Z` : '';

  return (
    <div className="rounded-lg bg-obsidian-950/60 border border-white/10 p-3.5 flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <span className="font-mono text-[11px] uppercase tracking-wider text-stone-400">
          {label}
        </span>
        <span className="font-mono text-[13px] font-semibold text-stone-100 tabular-nums">
          {latest}
          {unit}
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-20 overflow-visible" aria-hidden="true">
        <defs>
          <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.32" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0.0" />
          </linearGradient>
        </defs>
        {areaPath && <path d={areaPath} fill={`url(#${fillId})`} />}
        {linePath && (
          <path
            d={linePath}
            fill="none"
            stroke={stroke}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>
    </div>
  );
};
