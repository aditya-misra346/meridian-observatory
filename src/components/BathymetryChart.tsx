import { useMemo, useState } from 'react';
import type { BathymetryPoint } from '../data/types';

interface BathymetryChartProps {
  points: BathymetryPoint[];
  totalLengthKm: number;
  maxDepthMeters: number;
}

const VIEW_W = 380;
const VIEW_H = 152;
const PAD_LEFT = 46;
const PAD_RIGHT = 12;
const PAD_TOP = 16;
const PAD_BOTTOM = 24;

export function BathymetryChart({
  points,
  totalLengthKm,
  maxDepthMeters,
}: BathymetryChartProps) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const chart = useMemo(() => {
    const plotW = VIEW_W - PAD_LEFT - PAD_RIGHT;
    const plotH = VIEW_H - PAD_TOP - PAD_BOTTOM;
    const maxScaleDepth = Math.max(6000, Math.ceil(maxDepthMeters / 1000) * 1000);
    const maxDist = Math.max(totalLengthKm, points[points.length - 1]?.distanceKm ?? 1);

    const xOf = (distKm: number) => PAD_LEFT + (distKm / maxDist) * plotW;
    const yOf = (depthMeters: number) =>
      PAD_TOP + (Math.abs(depthMeters) / maxScaleDepth) * plotH;

    const coords = points.map((p) => ({
      ...p,
      x: Number(xOf(p.distanceKm).toFixed(1)),
      y: Number(yOf(p.depthMeters).toFixed(1)),
    }));

    const linePath = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x},${c.y}`)
      .join(' ');

    const first = coords[0];
    const last = coords[coords.length - 1];
    const bottomY = PAD_TOP + plotH;
    const areaPath =
      first && last
        ? `${linePath} L${last.x},${bottomY} L${first.x},${bottomY} Z`
        : '';

    const depthTicks: number[] = [];
    for (let d = 0; d <= maxScaleDepth; d += 2000) {
      depthTicks.push(d);
    }

    // Pick the deepest named feature to annotate statically on the chart
    let deepestFeature: (typeof coords)[number] | null = null;
    for (const c of coords) {
      if (
        c.feature &&
        (!deepestFeature || Math.abs(c.depthMeters) > Math.abs(deepestFeature.depthMeters))
      ) {
        deepestFeature = c;
      }
    }

    return {
      coords,
      linePath,
      areaPath,
      depthTicks,
      maxScaleDepth,
      maxDist,
      plotW,
      plotH,
      bottomY,
      yOf,
      deepestFeature,
    };
  }, [points, totalLengthKm, maxDepthMeters]);

  const activePoint =
    activeIdx !== null ? chart.coords[activeIdx] ?? null : chart.deepestFeature;

  return (
    <div
      className="border p-2.5"
      style={{
        backgroundColor: 'var(--bg-canvas)',
        borderColor: 'var(--border-hairline)',
        borderRadius: 'var(--radius-xs)',
      }}
    >
      {/* Header & Live Inspection Readout */}
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="micro-label">SEABED BATHYMETRY PROFILE</span>
        {activePoint && (
          <span className="mono-data text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            {activePoint.distanceKm.toLocaleString()} km ·{' '}
            <span style={{ color: 'var(--accent-signal)' }}>
              {activePoint.depthMeters.toLocaleString()} m
            </span>
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        className="w-full h-auto block"
        role="img"
        aria-label={`Seabed depth profile across ${totalLengthKm} kilometers, maximum depth ${maxDepthMeters} meters`}
        onMouseLeave={() => setActiveIdx(null)}
      >
        {/* Depth Gridlines */}
        {chart.depthTicks.map((depth) => {
          const y = Number(chart.yOf(-depth).toFixed(1));
          return (
            <g key={depth}>
              <line
                x1={PAD_LEFT}
                y1={y}
                x2={VIEW_W - PAD_RIGHT}
                y2={y}
                stroke={depth === 0 ? '#32323C' : '#1A1A22'}
                strokeWidth="1"
                strokeDasharray={depth === 0 ? undefined : '2 3'}
              />
              <text
                x={PAD_LEFT - 6}
                y={y + 3}
                textAnchor="end"
                fill="#585866"
                fontSize="9"
                fontFamily="JetBrains Mono Variable, JetBrains Mono, monospace"
              >
                {depth === 0 ? '0m' : `-${depth}`}
              </text>
            </g>
          );
        })}

        {/* Seafloor Mass Fill */}
        {chart.areaPath && <path d={chart.areaPath} fill="#18181C" />}

        {/* Subsea Cable Optical Path Trace */}
        {chart.linePath && (
          <path
            d={chart.linePath}
            fill="none"
            stroke="#FF5500"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        )}

        {/* Active Inspection Crosshair */}
        {activePoint && (
          <g>
            <line
              x1={activePoint.x}
              y1={PAD_TOP}
              x2={activePoint.x}
              y2={chart.bottomY}
              stroke="#32323C"
              strokeWidth="1"
              strokeDasharray="2 2"
            />
            <rect
              x={activePoint.x - 2.5}
              y={activePoint.y - 2.5}
              width="5"
              height="5"
              fill="#FF5500"
            />
          </g>
        )}

        {/* Interactive Point Targets */}
        {chart.coords.map((pt, idx) => (
          <circle
            key={`${pt.distanceKm}-${idx}`}
            cx={pt.x}
            cy={pt.y}
            r="9"
            fill="transparent"
            className="cursor-crosshair"
            onMouseEnter={() => setActiveIdx(idx)}
            onFocus={() => setActiveIdx(idx)}
            tabIndex={0}
            role="button"
            aria-label={`${pt.distanceKm} km, depth ${pt.depthMeters} m${pt.feature ? `, ${pt.feature}` : ''}`}
          />
        ))}

        {/* X-Axis Distance Ticks */}
        <text
          x={PAD_LEFT}
          y={VIEW_H - 6}
          textAnchor="start"
          fill="#585866"
          fontSize="9"
          fontFamily="JetBrains Mono Variable, JetBrains Mono, monospace"
        >
          0 km
        </text>
        <text
          x={PAD_LEFT + chart.plotW * 0.5}
          y={VIEW_H - 6}
          textAnchor="middle"
          fill="#585866"
          fontSize="9"
          fontFamily="JetBrains Mono Variable, JetBrains Mono, monospace"
        >
          {Math.round(chart.maxDist * 0.5).toLocaleString()} km
        </text>
        <text
          x={VIEW_W - PAD_RIGHT}
          y={VIEW_H - 6}
          textAnchor="end"
          fill="#585866"
          fontSize="9"
          fontFamily="JetBrains Mono Variable, JetBrains Mono, monospace"
        >
          {Math.round(chart.maxDist).toLocaleString()} km
        </text>
      </svg>

      {/* Geomorphic Feature Caption */}
      <div
        className="mt-1.5 pt-1.5 border-t flex items-center justify-between gap-2"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <span className="micro-label">FEATURE</span>
        <span className="mono-data text-[11px] truncate" style={{ color: 'var(--text-primary)' }}>
          {activePoint?.feature ?? 'Abyssal Basin Floor'}
        </span>
      </div>
    </div>
  );
}
