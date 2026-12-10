import { useCallback, useMemo, useRef, useState } from 'react';
import type React from 'react';
import type { BathymetryPoint } from '../data/types';

interface BathymetryChartProps {
  points: BathymetryPoint[];
  totalLengthKm: number;
  maxDepthMeters: number;
  onScrubDistanceKm?: (distanceKm: number | null) => void;
  comparePoints?: BathymetryPoint[];
  compareLengthKm?: number;
  compareMaxDepthMeters?: number;
  compareLabel?: string;
}

const VIEW_W = 380;
const VIEW_H = 166;
const PAD_LEFT = 46;
const PAD_RIGHT = 12;
const PAD_TOP = 16;
const PAD_BOTTOM = 24;

function getDepthZoneLabel(depthMeters: number): string {
  const abs = Math.abs(depthMeters);
  if (abs <= 200) return 'SHELF (0–200m)';
  if (abs <= 3000) return 'BATHYAL (200–3,000m)';
  if (abs <= 6000) return 'ABYSSAL (3–6,000m)';
  return 'HADAL (>6,000m)';
}

function interpolateDepthAtKm(points: BathymetryPoint[], km: number): number {
  if (points.length === 0) return 0;
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return 0;
  if (km <= first.distanceKm) return first.depthMeters;
  if (km >= last.distanceKm) return last.depthMeters;

  for (let i = 0; i < points.length - 1; i++) {
    const p = points[i];
    const next = points[i + 1];
    if (p && next && km >= p.distanceKm && km <= next.distanceKm) {
      const span = Math.max(next.distanceKm - p.distanceKm, 1);
      const t = (km - p.distanceKm) / span;
      return Math.round(p.depthMeters + (next.depthMeters - p.depthMeters) * t);
    }
  }
  return last.depthMeters;
}

export function BathymetryChart({
  points,
  totalLengthKm,
  maxDepthMeters,
  onScrubDistanceKm,
  comparePoints,
  compareLengthKm,
  compareMaxDepthMeters,
  compareLabel,
}: BathymetryChartProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [scrubKm, setScrubKm] = useState<number | null>(null);
  const scrubbingRef = useRef(false);

  const chart = useMemo(() => {
    const plotW = VIEW_W - PAD_LEFT - PAD_RIGHT;
    const plotH = VIEW_H - PAD_TOP - PAD_BOTTOM;
    const deepestCombined = Math.max(maxDepthMeters, compareMaxDepthMeters ?? 0);
    const maxScaleDepth = Math.max(6000, Math.ceil(deepestCombined / 1000) * 1000);
    const maxDist = Math.max(
      totalLengthKm,
      points[points.length - 1]?.distanceKm ?? 1,
      compareLengthKm ?? 0
    );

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

    const comparePath =
      comparePoints && comparePoints.length >= 2
        ? comparePoints
            .map(
              (p, idx) =>
                `${idx === 0 ? 'M' : 'L'}${Number(xOf(p.distanceKm).toFixed(1))},${Number(
                  yOf(p.depthMeters).toFixed(1)
                )}`
            )
            .join(' ')
        : '';

    const first = coords[0];
    const last = coords[coords.length - 1];
    const bottomY = PAD_TOP + plotH;
    const areaPath =
      first && last ? `${linePath} L${last.x},${bottomY} L${first.x},${bottomY} Z` : '';

    const depthTicks: number[] = [];
    for (let d = 0; d <= maxScaleDepth; d += 2000) depthTicks.push(d);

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
      comparePath,
      areaPath,
      depthTicks,
      maxScaleDepth,
      maxDist,
      plotW,
      plotH,
      bottomY,
      xOf,
      yOf,
      deepestFeature,
    };
  }, [points, totalLengthKm, maxDepthMeters, comparePoints, compareLengthKm, compareMaxDepthMeters]);

  const inspected = useMemo(() => {
    if (scrubKm === null) {
      if (!chart.deepestFeature) return null;
      const cmpDepth =
        comparePoints && comparePoints.length > 0 && chart.deepestFeature.distanceKm <= (compareLengthKm ?? 0)
          ? interpolateDepthAtKm(comparePoints, chart.deepestFeature.distanceKm)
          : null;
      return {
        distanceKm: chart.deepestFeature.distanceKm,
        depthMeters: chart.deepestFeature.depthMeters,
        compareDepthMeters: cmpDepth,
        x: chart.deepestFeature.x,
        y: chart.deepestFeature.y,
        feature: chart.deepestFeature.feature ?? 'Abyssal Basin Floor',
      };
    }

    const clamped = Math.min(chart.maxDist, Math.max(0, scrubKm));
    const depthMeters = interpolateDepthAtKm(points, Math.min(clamped, totalLengthKm));
    const compareDepthMeters =
      comparePoints && comparePoints.length > 0 && clamped <= (compareLengthKm ?? 0)
        ? interpolateDepthAtKm(comparePoints, clamped)
        : null;

    let nearestFeature: string | undefined;
    let nearestDist = Infinity;
    for (const p of points) {
      if (p.feature) {
        const d = Math.abs(p.distanceKm - clamped);
        if (d < nearestDist && d <= chart.maxDist * 0.14) {
          nearestDist = d;
          nearestFeature = p.feature;
        }
      }
    }

    return {
      distanceKm: Math.round(clamped),
      depthMeters,
      compareDepthMeters,
      x: Number(chart.xOf(clamped).toFixed(1)),
      y: Number(chart.yOf(depthMeters).toFixed(1)),
      feature: nearestFeature ?? getDepthZoneLabel(depthMeters),
    };
  }, [scrubKm, chart, points, totalLengthKm, comparePoints, compareLengthKm]);

  const setScrubValue = useCallback(
    (km: number | null) => {
      setScrubKm(km);
      onScrubDistanceKm?.(km);
    },
    [onScrubDistanceKm]
  );

  const updateScrubFromClientX = useCallback(
    (clientX: number) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0) return;

      const svgX = ((clientX - rect.left) / rect.width) * VIEW_W;
      const frac = Math.min(1, Math.max(0, (svgX - PAD_LEFT) / chart.plotW));
      setScrubValue(Math.round(frac * chart.maxDist));
    },
    [chart.plotW, chart.maxDist, setScrubValue]
  );

  const clearScrub = useCallback(() => {
    scrubbingRef.current = false;
    setScrubValue(null);
  }, [setScrubValue]);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubbingRef.current = true;
    updateScrubFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' || scrubbingRef.current) {
      updateScrubFromClientX(e.clientX);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    scrubbingRef.current = false;
  };

  const handleKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    const step = Math.max(25, Math.round(chart.maxDist * (e.shiftKey ? 0.01 : 0.05)));
    const current = scrubKm ?? inspected?.distanceKm ?? 0;

    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      setScrubValue(Math.min(chart.maxDist, current + step));
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      setScrubValue(Math.max(0, current - step));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setScrubValue(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setScrubValue(chart.maxDist);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      clearScrub();
    }
  };

  const bathyalY = Number(chart.yOf(-200).toFixed(1));
  const abyssalY = Number(chart.yOf(-3000).toFixed(1));
  const hadalY = Number(chart.yOf(-6000).toFixed(1));

  return (
    <div
      className="border p-2.5"
      style={{
        backgroundColor: 'var(--bg-canvas)',
        borderColor: 'var(--border-hairline)',
        borderRadius: 'var(--radius-xs)',
      }}
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="micro-label">
          {compareLabel ? 'DUAL BATHYMETRY OVERLAY' : 'SEABED BATHYMETRY · SCRUB / ←→'}
        </span>
        {inspected && (
          <span className="mono-data text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            {inspected.distanceKm.toLocaleString()} km ·{' '}
            <span style={{ color: 'var(--accent-signal)' }}>
              {inspected.depthMeters.toLocaleString()} m
            </span>
            {inspected.compareDepthMeters !== null && (
              <span style={{ color: 'var(--text-primary)' }}>
                {' '}
                / {inspected.compareDepthMeters.toLocaleString()} m
              </span>
            )}
          </span>
        )}
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        className="w-full h-auto block cursor-crosshair select-none"
        style={{ touchAction: 'pan-y' }}
        tabIndex={0}
        role="slider"
        aria-label="Scrub distance along seabed bathymetry profile"
        aria-valuemin={0}
        aria-valuemax={Math.round(chart.maxDist)}
        aria-valuenow={inspected?.distanceKm ?? 0}
        aria-valuetext={
          inspected
            ? `${inspected.distanceKm.toLocaleString()} kilometers, depth ${inspected.depthMeters.toLocaleString()} meters, ${inspected.feature}`
            : undefined
        }
        onKeyDown={handleKeyDown}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={clearScrub}
        onMouseLeave={clearScrub}
      >
        <rect
          x={PAD_LEFT}
          y={bathyalY}
          width={chart.plotW}
          height={Math.max(0, abyssalY - bathyalY)}
          fill="rgba(255,255,255,0.012)"
        />
        <rect
          x={PAD_LEFT}
          y={abyssalY}
          width={chart.plotW}
          height={Math.max(0, Math.min(hadalY, chart.bottomY) - abyssalY)}
          fill="rgba(255,255,255,0.022)"
        />
        {chart.maxScaleDepth > 6000 && (
          <rect
            x={PAD_LEFT}
            y={hadalY}
            width={chart.plotW}
            height={Math.max(0, chart.bottomY - hadalY)}
            fill="rgba(255,85,0,0.03)"
          />
        )}

        <text
          x={VIEW_W - PAD_RIGHT - 3}
          y={abyssalY - 4}
          textAnchor="end"
          fill="#3E3E4C"
          fontSize="7.5"
          fontFamily="JetBrains Mono Variable, JetBrains Mono, monospace"
        >
          BATHYAL
        </text>
        <text
          x={VIEW_W - PAD_RIGHT - 3}
          y={Math.min(hadalY, chart.bottomY) - 4}
          textAnchor="end"
          fill="#3E3E4C"
          fontSize="7.5"
          fontFamily="JetBrains Mono Variable, JetBrains Mono, monospace"
        >
          ABYSSAL
        </text>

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

        {chart.areaPath && <path d={chart.areaPath} fill="#18181C" />}

        {/* Optional Secondary Comparison Cable Profile (Dashed #9494A3) */}
        {chart.comparePath && (
          <path
            d={chart.comparePath}
            fill="none"
            stroke="#9494A3"
            strokeWidth="1.4"
            strokeDasharray="4 3"
            strokeLinejoin="round"
          />
        )}

        {/* Primary Cable Profile (#FF5500) */}
        {chart.linePath && (
          <path
            d={chart.linePath}
            fill="none"
            stroke="#FF5500"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        )}

        {inspected && (
          <g>
            <line
              x1={inspected.x}
              y1={PAD_TOP}
              x2={inspected.x}
              y2={chart.bottomY}
              stroke="#32323C"
              strokeWidth="1"
              strokeDasharray="2 2"
            />
            <rect
              x={inspected.x - 2.5}
              y={inspected.y - 2.5}
              width="5"
              height="5"
              fill="#FF5500"
            />
          </g>
        )}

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

      <div
        className="mt-1.5 pt-1.5 border-t flex items-center justify-between gap-2"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <span className="micro-label">ZONE / FEATURE</span>
        <span className="mono-data text-[11px] truncate" style={{ color: 'var(--text-primary)' }}>
          {inspected?.feature ?? 'Abyssal Basin Floor'}
        </span>
      </div>
    </div>
  );
}
