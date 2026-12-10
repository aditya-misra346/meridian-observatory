import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Cable,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Play,
  Radio,
  ShieldAlert,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { SUBSEA_CHOKEPOINTS } from '../data/chokepoints';
import { EXCHANGE_HUBS, LANDING_STATIONS, STATION_BY_ID } from '../data/stations';
import type { ChokepointId, FiberProfileId, PingRunSpec } from '../data/types';
import {
  FIBER_PROFILES,
  OPERATIONAL_FIXED_OVERHEAD_MS,
  OPERATIONAL_OVERHEAD_FACTOR,
  SPEED_OF_LIGHT_VACUUM_KM_S,
  computeChokepointImpact,
  getNodeDisplayName,
  isBranchingUnitNode,
  type DiversePathsResult,
  type OpticalPathResult,
} from '../engine/opticalPhysics';
import type { Breakpoint } from '../hooks/useViewport';

interface LatencySimulatorProps {
  originId: string;
  destinationId: string;
  avoidFaulted: boolean;
  includePlanned: boolean;
  fiberProfile: FiberProfileId;
  activeChokepointId: ChokepointId | null;
  pingRun: PingRunSpec | null;
  onChangeOrigin: (id: string) => void;
  onChangeDestination: (id: string) => void;
  onSelectCorridor: (originId: string, destinationId: string) => void;
  onSwap: () => void;
  onToggleAvoidFaulted: () => void;
  onToggleIncludePlanned: () => void;
  onChangeFiberProfile: (profile: FiberProfileId) => void;
  onChangeChokepoint: (id: ChokepointId | null) => void;
  onTogglePingTrace: () => void;
  result: OpticalPathResult | null;
  diversePaths: DiversePathsResult | null;
  selectedPathIndex: number;
  onSelectPathIndex: (idx: number) => void;
  failoverBaseline: OpticalPathResult | null;
  onInspectCable: (cableId: string) => void;
  onInspectStation: (stationId: string) => void;
  onClose?: () => void;
  mobileMapExpanded?: boolean;
  onToggleMobileMapExpanded?: () => void;
  prefersReducedMotion: boolean;
  breakpoint: Breakpoint;
}

const PRESET_CORRIDORS: Array<{ label: string; origin: string; dest: string }> = [
  { label: 'BOM ↔ FRA', origin: 'bom', dest: 'fra' },
  { label: 'TYO ↔ LAX', origin: 'tyo', dest: 'lax' },
  { label: 'MRS ↔ SIN', origin: 'mrs', dest: 'sin' },
  { label: 'LON ↔ SYD', origin: 'lon', dest: 'syd' },
  { label: 'LOS ↔ SAO', origin: 'los', dest: 'sao' },
];

/**
 * Isolated zero-re-render millisecond stopwatch leaf component.
 * Updates a single DOM span directly via rAF so parent Simulator & App never re-render at 60Hz.
 */
const PingStopwatch = memo(function PingStopwatch({
  pingRun,
}: {
  pingRun: PingRunSpec | null;
}) {
  const spanRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const el = spanRef.current;
    if (!el) return;

    if (!pingRun) {
      el.textContent = '100× SLOW';
      return;
    }

    el.textContent = `0.0 / ${pingRun.totalRttMs.toFixed(1)} ms`;
    let rafId = 0;
    const tick = (now: number) => {
      const frac = Math.min(1, Math.max(0, (now - pingRun.startTimeMs) / pingRun.animDurationMs));
      el.textContent = `${(frac * pingRun.totalRttMs).toFixed(1)} / ${pingRun.totalRttMs.toFixed(1)} ms`;
      if (frac < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [pingRun]);

  return (
    <span
      ref={spanRef}
      className="mono-data text-[11px]"
      style={{ color: 'var(--accent-signal)' }}
    />
  );
});

/**
 * Precision 76px Cumulative Distance-vs-Latency Step Chart (SVG).
 */
const CumulativeLatencyChart = memo(function CumulativeLatencyChart({
  result,
}: {
  result: OpticalPathResult;
}) {
  const W = 360;
  const H = 76;
  const PAD_L = 34;
  const PAD_R = 10;
  const PAD_T = 10;
  const PAD_B = 18;
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;

  const totalKm = Math.max(result.totalDistanceKm, 1);
  const totalOneWayMs = Math.max(result.fiberRttMs * 0.5, 0.1);

  const segments = useMemo(() => {
    let accKm = 0;
    let accMs = 0;
    return result.hops.map((hop) => {
      const startKm = accKm;
      const startMs = accMs;
      accKm += hop.distanceKm;
      accMs += hop.fiberRttMs * 0.5;
      return {
        x1: Number((PAD_L + (startKm / totalKm) * plotW).toFixed(1)),
        y1: Number((PAD_T + plotH - (startMs / totalOneWayMs) * plotH).toFixed(1)),
        x2: Number((PAD_L + (accKm / totalKm) * plotW).toFixed(1)),
        y2: Number((PAD_T + plotH - (accMs / totalOneWayMs) * plotH).toFixed(1)),
        segmentType: hop.segmentType,
        label: hop.label,
      };
    });
  }, [result.hops, totalKm, totalOneWayMs, plotW, plotH]);

  return (
    <div
      className="p-2.5 border"
      style={{
        backgroundColor: 'var(--bg-canvas)',
        borderColor: 'var(--border-hairline)',
        borderRadius: 'var(--radius-xs)',
      }}
    >
      <div className="flex items-center justify-between mb-1">
        <span className="micro-label">CUMULATIVE ONE-WAY LATENCY PROFILE</span>
        <span className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
          <span style={{ color: '#FF5500' }}>■</span> SUBSEA ·{' '}
          <span style={{ color: '#9494A3' }}>■</span> TERRESTRIAL
        </span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto block"
        role="img"
        aria-label={`Cumulative one-way optical latency profile reaching ${totalOneWayMs.toFixed(1)} ms over ${totalKm.toLocaleString()} km`}
      >
        {/* Gridlines */}
        <line x1={PAD_L} y1={PAD_T} x2={W - PAD_R} y2={PAD_T} stroke="#1B1B23" strokeWidth="1" strokeDasharray="2 3" />
        <line x1={PAD_L} y1={PAD_T + plotH * 0.5} x2={W - PAD_R} y2={PAD_T + plotH * 0.5} stroke="#1B1B23" strokeWidth="1" strokeDasharray="2 3" />
        <line x1={PAD_L} y1={PAD_T + plotH} x2={W - PAD_R} y2={PAD_T + plotH} stroke="#282832" strokeWidth="1" />

        {/* Y-Axis Labels */}
        <text x={PAD_L - 4} y={PAD_T + 3} textAnchor="end" fill="#585866" fontSize="8" fontFamily="JetBrains Mono Variable, monospace">
          {totalOneWayMs.toFixed(0)}ms
        </text>
        <text x={PAD_L - 4} y={PAD_T + plotH + 3} textAnchor="end" fill="#585866" fontSize="8" fontFamily="JetBrains Mono Variable, monospace">
          0ms
        </text>

        {/* Segments & Station Transition Ticks */}
        {segments.map((seg, i) => (
          <g key={i}>
            <line
              x1={seg.x1}
              y1={seg.y1}
              x2={seg.x2}
              y2={seg.y2}
              stroke={seg.segmentType === 'SUBSEA' ? '#FF5500' : '#9494A3'}
              strokeWidth="1.75"
              strokeDasharray={seg.segmentType === 'TERRESTRIAL' ? '3 2' : undefined}
            />
            <line
              x1={seg.x2}
              y1={PAD_T + plotH}
              x2={seg.x2}
              y2={PAD_T + plotH + 3}
              stroke="#32323C"
              strokeWidth="1"
            />
            <rect
              x={seg.x2 - 1.5}
              y={seg.y2 - 1.5}
              width="3"
              height="3"
              fill={seg.segmentType === 'SUBSEA' ? '#FF5500' : '#F2F2F5'}
            />
          </g>
        ))}

        {/* X-Axis Distance Labels */}
        <text x={PAD_L} y={H - 3} textAnchor="start" fill="#585866" fontSize="8" fontFamily="JetBrains Mono Variable, monospace">
          0 km
        </text>
        <text x={W - PAD_R} y={H - 3} textAnchor="end" fill="#585866" fontSize="8" fontFamily="JetBrains Mono Variable, monospace">
          {totalKm.toLocaleString()} km
        </text>
      </svg>
    </div>
  );
});

export function LatencySimulator({
  originId,
  destinationId,
  avoidFaulted,
  includePlanned,
  fiberProfile,
  activeChokepointId,
  pingRun,
  onChangeOrigin,
  onChangeDestination,
  onSelectCorridor,
  onSwap,
  onToggleAvoidFaulted,
  onToggleIncludePlanned,
  onChangeFiberProfile,
  onChangeChokepoint,
  onTogglePingTrace,
  result,
  diversePaths,
  selectedPathIndex,
  onSelectPathIndex,
  failoverBaseline,
  onInspectCable,
  onInspectStation,
  onClose,
  mobileMapExpanded,
  onToggleMobileMapExpanded,
  prefersReducedMotion,
  breakpoint,
}: LatencySimulatorProps) {
  const [copiedMode, setCopiedMode] = useState<'md' | 'json' | null>(null);

  const isMobile = breakpoint === 'mobile';
  const isTablet = breakpoint === 'tablet';

  const coastalStations = LANDING_STATIONS.filter((s) => !s.isExchangeHub);

  const chokepointReport = useMemo(() => {
    if (!activeChokepointId) return null;
    return computeChokepointImpact(activeChokepointId, includePlanned, fiberProfile);
  }, [activeChokepointId, includePlanned, fiberProfile]);

  const vacuumSharePct = result
    ? Math.min(100, (result.vacuumRttMs / result.operationalRttMs) * 100)
    : 0;
  const mediumDeltaPct = result
    ? Math.min(
        100 - vacuumSharePct,
        Math.max(0, ((result.fiberRttMs - result.vacuumRttMs) / result.operationalRttMs) * 100)
      )
    : 0;

  const failoverDeltaMs =
    result && failoverBaseline
      ? result.operationalRttMs - failoverBaseline.operationalRttMs
      : 0;
  const failoverDeltaKm =
    result && failoverBaseline
      ? result.totalDistanceKm - failoverBaseline.totalDistanceKm
      : 0;

  const handleCopyExport = (mode: 'md' | 'json') => {
    if (!result) return;
    const orig = STATION_BY_ID.get(result.originId);
    const dest = STATION_BY_ID.get(result.destinationId);

    const payload =
      mode === 'json'
        ? JSON.stringify(
            {
              origin: { id: result.originId, city: orig?.city, country: orig?.countryCode },
              destination: { id: result.destinationId, city: dest?.city, country: dest?.countryCode },
              fiberProfile: result.fiberProfile,
              chokepointOutage: activeChokepointId,
              avoidFaulted,
              includePlanned,
              totalDistanceKm: result.totalDistanceKm,
              greatCircleKm: result.greatCircleKm,
              tortuosityRatio: Number(result.tortuosityRatio.toFixed(3)),
              vacuumRttMs: Number(result.vacuumRttMs.toFixed(2)),
              fiberRttMs: Number(result.fiberRttMs.toFixed(2)),
              operationalRttMs: Number(result.operationalRttMs.toFixed(2)),
              hops: result.hops.map((h) => ({
                from: getNodeDisplayName(h.fromStationId),
                to: getNodeDisplayName(h.toStationId),
                system: h.label,
                segmentType: h.segmentType,
                distanceKm: h.distanceKm,
                fiberRttMs: Number(h.fiberRttMs.toFixed(2)),
              })),
            },
            null,
            2
          )
        : [
            `# MERIDIAN // Optical Path Brief`,
            `- **Route:** ${orig?.city ?? result.originId} (${orig?.countryCode ?? ''}) → ${dest?.city ?? result.destinationId} (${dest?.countryCode ?? ''})`,
            `- **Medium:** ${result.fiberProfile.name} (n=${result.fiberProfile.refractiveIndex})`,
            `- **Distance:** ${result.totalDistanceKm.toLocaleString()} km (${result.tortuosityRatio.toFixed(2)}× geodesic)`,
            `- **RTT Floor:** Vacuum ${result.vacuumRttMs.toFixed(2)} ms | Fiber ${result.fiberRttMs.toFixed(2)} ms | Operational **${result.operationalRttMs.toFixed(2)} ms**`,
            ``,
            `| # | Segment | System | Type | Distance | Fiber RTT |`,
            `|---|---|---|---|---:|---:|`,
            ...result.hops.map(
              (h, i) =>
                `| ${String(i + 1).padStart(2, '0')} | ${getNodeDisplayName(h.fromStationId)} → ${getNodeDisplayName(h.toStationId)} | ${h.label} | ${h.segmentType} | ${h.distanceKm.toLocaleString()} km | ${h.fiberRttMs.toFixed(1)} ms |`
            ),
          ].join('\n');

    void navigator.clipboard?.writeText(payload).then(() => {
      setCopiedMode(mode);
      window.setTimeout(() => setCopiedMode(null), 1800);
    });
  };

  return (
    <section
      aria-label="Optical Path & Latency Physics Simulator"
      className="simulator-container h-full flex flex-col border-r overflow-hidden shrink-0"
      style={{
        width: isMobile ? '100%' : isTablet ? '360px' : '430px',
        backgroundColor: 'var(--bg-surface-1)',
        borderColor: 'var(--border-hairline)',
      }}
    >
      {/* Panel Header */}
      <div
        className="shrink-0 px-4 py-3 border-b flex items-center justify-between gap-2"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <div className="min-w-0">
          <div className="micro-label">DIJKSTRA SUBSEA PHYSICS ENGINE</div>
          <h1 className="heading-lg mt-0.5 truncate">Optical Path Simulator</h1>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isMobile && onToggleMobileMapExpanded && (
            <button
              type="button"
              onClick={onToggleMobileMapExpanded}
              className="mono-data text-[10px] px-2 min-h-[36px] inline-flex items-center gap-1 border"
              style={{
                borderColor: 'var(--border-strong)',
                backgroundColor: 'var(--bg-surface-2)',
                color: 'var(--text-primary)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              {mobileMapExpanded ? (
                <>
                  <ChevronUp size={12} /> COLLAPSE MAP
                </>
              ) : (
                <>
                  <ChevronDown size={12} /> EXPAND MAP
                </>
              )}
            </button>
          )}
          {result && !isMobile && (
            <>
              <button
                type="button"
                onClick={() => handleCopyExport('md')}
                aria-label="Copy route brief as Markdown"
                className="mono-data text-[10px] px-2 h-[30px] inline-flex items-center gap-1 border"
                style={{
                  borderColor:
                    copiedMode === 'md' ? 'var(--accent-signal-border)' : 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-surface-2)',
                  color: copiedMode === 'md' ? 'var(--accent-signal)' : 'var(--text-secondary)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                {copiedMode === 'md' ? <Check size={11} /> : <Copy size={11} />}
                <span>MD</span>
              </button>
              <button
                type="button"
                onClick={() => handleCopyExport('json')}
                aria-label="Copy route brief as JSON"
                className="mono-data text-[10px] px-2 h-[30px] inline-flex items-center gap-1 border"
                style={{
                  borderColor:
                    copiedMode === 'json' ? 'var(--accent-signal-border)' : 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-surface-2)',
                  color: copiedMode === 'json' ? 'var(--accent-signal)' : 'var(--text-secondary)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                {copiedMode === 'json' ? <Check size={11} /> : <Copy size={11} />}
                <span>JSON</span>
              </button>
            </>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Return to full Atlas"
              className="flex items-center justify-center border"
              style={{
                width: isMobile || isTablet ? '44px' : '30px',
                height: isMobile || isTablet ? '44px' : '30px',
                borderColor: 'var(--border-hairline)',
                backgroundColor: 'var(--bg-surface-2)',
                color: 'var(--text-secondary)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              <X size={15} strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto meridian-scroll p-4 flex flex-col gap-3.5">
        {/* Hub Selection Controls */}
        <div
          className="p-3 border flex flex-col gap-2.5"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-hairline)',
            borderRadius: 'var(--radius-xs)',
          }}
        >
          <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
            <label className="flex flex-col gap-1 min-w-0">
              <span className="micro-label">ORIGIN HUB</span>
              <select
                value={originId}
                onChange={(e) => onChangeOrigin(e.target.value)}
                className="w-full px-2 border text-[13px] truncate"
                style={{
                  height: isMobile || isTablet ? '44px' : '34px',
                  backgroundColor: 'var(--bg-surface-2)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                <optgroup label="Global Exchange Hubs">
                  {EXCHANGE_HUBS.map((hub) => (
                    <option key={hub.id} value={hub.id}>
                      {hub.city} ({hub.countryCode})
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Coastal Landing Stations">
                  {coastalStations.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.city} ({st.countryCode})
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>

            <button
              type="button"
              onClick={onSwap}
              aria-label="Swap origin and destination hubs"
              className="flex items-center justify-center border transition-colors hover:border-[var(--accent-signal-border)]"
              style={{
                width: isMobile || isTablet ? '44px' : '34px',
                height: isMobile || isTablet ? '44px' : '34px',
                backgroundColor: 'var(--bg-surface-2)',
                borderColor: 'var(--border-strong)',
                color: 'var(--accent-signal)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              <ArrowLeftRight size={14} strokeWidth={1.75} />
            </button>

            <label className="flex flex-col gap-1 min-w-0">
              <span className="micro-label">DESTINATION HUB</span>
              <select
                value={destinationId}
                onChange={(e) => onChangeDestination(e.target.value)}
                className="w-full px-2 border text-[13px] truncate"
                style={{
                  height: isMobile || isTablet ? '44px' : '34px',
                  backgroundColor: 'var(--bg-surface-2)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                <optgroup label="Global Exchange Hubs">
                  {EXCHANGE_HUBS.map((hub) => (
                    <option key={hub.id} value={hub.id}>
                      {hub.city} ({hub.countryCode})
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Coastal Landing Stations">
                  {coastalStations.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.city} ({st.countryCode})
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap gap-1 pt-0.5">
            {PRESET_CORRIDORS.map((preset) => {
              const active =
                (originId === preset.origin && destinationId === preset.dest) ||
                (originId === preset.dest && destinationId === preset.origin);
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => onSelectCorridor(preset.origin, preset.dest)}
                  className="mono-data text-[10px] px-2 py-1 border transition-colors"
                  style={{
                    minHeight: isMobile || isTablet ? '34px' : '24px',
                    borderRadius: 'var(--radius-xs)',
                    borderColor: active
                      ? 'var(--accent-signal-border)'
                      : 'var(--border-hairline)',
                    backgroundColor: active
                      ? 'var(--accent-signal-dim)'
                      : 'var(--bg-surface-1)',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {/* Fiber Medium Selector */}
          <div>
            <div className="micro-label mb-1">FIBER MEDIUM (REFRACTIVE INDEX)</div>
            <div className="grid grid-cols-3 gap-1" role="group" aria-label="Fiber refractive profile">
              {(['G654E', 'G652D', 'HOLLOW_CORE'] as const).map((pid) => {
                const spec = FIBER_PROFILES[pid];
                const active = fiberProfile === pid;
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => onChangeFiberProfile(pid)}
                    aria-pressed={active}
                    className="mono-data text-[10px] px-1.5 py-1.5 border text-center"
                    style={{
                      minHeight: isMobile || isTablet ? '38px' : '30px',
                      borderRadius: 'var(--radius-xs)',
                      borderColor: active
                        ? 'var(--accent-signal-border)'
                        : 'var(--border-hairline)',
                      backgroundColor: active
                        ? 'var(--accent-signal-dim)'
                        : 'var(--bg-surface-1)',
                      color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    }}
                  >
                    <div>{spec.shortLabel}</div>
                    <div className="text-[9px]" style={{ color: 'var(--text-muted)' }}>
                      n={spec.refractiveIndex}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Routing Constraint Toggles */}
          <div className="grid grid-cols-1 gap-1.5">
            <button
              type="button"
              onClick={onToggleAvoidFaulted}
              aria-pressed={avoidFaulted}
              className="flex items-center justify-between px-2.5 py-1.5 border text-left"
              style={{
                minHeight: isMobile || isTablet ? '44px' : '32px',
                backgroundColor: avoidFaulted
                  ? 'rgba(239, 68, 68, 0.1)'
                  : 'var(--bg-surface-1)',
                borderColor: avoidFaulted
                  ? 'rgba(239, 68, 68, 0.45)'
                  : 'var(--border-hairline)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              <span className="flex items-center gap-2 text-[12px]" style={{ color: 'var(--text-primary)' }}>
                <ShieldAlert
                  size={13}
                  style={{ color: avoidFaulted ? 'var(--status-fault)' : 'var(--text-muted)' }}
                />
                Route Around Active Faults
              </span>
              <span
                className="mono-data text-[10px] px-1.5 py-0.5 border"
                style={{
                  borderRadius: 'var(--radius-xs)',
                  borderColor: avoidFaulted
                    ? 'rgba(239, 68, 68, 0.45)'
                    : 'var(--border-strong)',
                  color: avoidFaulted ? 'var(--status-fault)' : 'var(--text-muted)',
                }}
              >
                {avoidFaulted ? 'ACTIVE' : 'OFF'}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleIncludePlanned}
              aria-pressed={includePlanned}
              className="flex items-center justify-between px-2.5 py-1.5 border text-left"
              style={{
                minHeight: isMobile || isTablet ? '44px' : '32px',
                backgroundColor: includePlanned
                  ? 'rgba(99, 102, 241, 0.12)'
                  : 'var(--bg-surface-1)',
                borderColor: includePlanned
                  ? 'rgba(99, 102, 241, 0.45)'
                  : 'var(--border-hairline)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              <span className="flex items-center gap-2 text-[12px]" style={{ color: 'var(--text-primary)' }}>
                <Sparkles
                  size={13}
                  style={{ color: includePlanned ? 'var(--status-planned)' : 'var(--text-muted)' }}
                />
                Include Planned (Pre-RFS) Systems
              </span>
              <span
                className="mono-data text-[10px] px-1.5 py-0.5 border"
                style={{
                  borderRadius: 'var(--radius-xs)',
                  borderColor: includePlanned
                    ? 'rgba(99, 102, 241, 0.45)'
                    : 'var(--border-strong)',
                  color: includePlanned ? 'var(--status-planned)' : 'var(--text-muted)',
                }}
              >
                {includePlanned ? 'ON' : 'LIT ONLY'}
              </span>
            </button>
          </div>

          {/* PING TRACE Zero-Re-Render Photon Race Trigger */}
          {result && !prefersReducedMotion && (
            <button
              type="button"
              onClick={onTogglePingTrace}
              className="w-full px-2.5 py-2 border flex items-center justify-between gap-2 transition-colors"
              style={{
                minHeight: isMobile || isTablet ? '44px' : '34px',
                backgroundColor: pingRun ? 'var(--accent-signal-dim)' : 'var(--bg-surface-2)',
                borderColor: pingRun ? 'var(--accent-signal-border)' : 'var(--border-strong)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              <span className="inline-flex items-center gap-2 mono-data text-[11px]" style={{ color: 'var(--text-primary)' }}>
                {pingRun ? (
                  <Square size={11} style={{ color: 'var(--accent-signal)' }} />
                ) : (
                  <Play size={11} style={{ color: 'var(--accent-signal)' }} />
                )}
                <span>{pingRun ? 'STOP PING TRACE' : 'PING TRACE (FIBER vs VACUUM)'}</span>
              </span>
              <PingStopwatch pingRun={pingRun} />
            </button>
          )}
        </div>

        {/* Dynamic Chokepoint Stress Test (Top 4 Most-Impacted Clickable Corridors) */}
        <div
          className="p-3 border flex flex-col gap-2"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: activeChokepointId ? 'rgba(239, 68, 68, 0.45)' : 'var(--border-hairline)',
            borderRadius: 'var(--radius-xs)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="micro-label inline-flex items-center gap-1.5">
              <Radio size={11} style={{ color: activeChokepointId ? 'var(--status-fault)' : 'var(--text-muted)' }} />
              CHOKEPOINT STRESS TEST
            </span>
            {activeChokepointId && (
              <button
                type="button"
                onClick={() => onChangeChokepoint(null)}
                className="mono-data text-[10px] px-1.5 py-0.5 border"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-secondary)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                CLEAR
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1">
            {SUBSEA_CHOKEPOINTS.map((cp) => {
              const active = activeChokepointId === cp.id;
              return (
                <button
                  key={cp.id}
                  type="button"
                  onClick={() => onChangeChokepoint(active ? null : cp.id)}
                  aria-pressed={active}
                  className="mono-data text-[10px] px-2 py-1.5 border text-left truncate"
                  style={{
                    minHeight: isMobile || isTablet ? '36px' : '28px',
                    borderRadius: 'var(--radius-xs)',
                    borderColor: active ? 'rgba(239, 68, 68, 0.55)' : 'var(--border-hairline)',
                    backgroundColor: active ? 'rgba(239, 68, 68, 0.12)' : 'var(--bg-surface-1)',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                >
                  {cp.shortName}
                </button>
              );
            })}
          </div>

          {chokepointReport && (
            <div className="pt-2 border-t flex flex-col gap-2" style={{ borderColor: 'var(--border-hairline)' }}>
              <div className="flex items-center justify-between mono-data text-[11px]">
                <span style={{ color: 'var(--text-secondary)' }}>
                  {chokepointReport.affectedCableNames.length} SYSTEMS · {chokepointReport.totalReroutedPairs} PAIRS HIT
                </span>
                <span style={{ color: 'var(--status-fault)' }}>
                  -{chokepointReport.severedCapacityTbps.toLocaleString()} Tbps
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1">
                {chokepointReport.corridorImpacts.map((cor) => {
                  const isActivePair =
                    (originId === cor.originId && destinationId === cor.destinationId) ||
                    (originId === cor.destinationId && destinationId === cor.originId);
                  return (
                    <button
                      key={cor.label}
                      type="button"
                      onClick={() => onSelectCorridor(cor.originId, cor.destinationId)}
                      title={`Simulate ${cor.label} under this chokepoint outage`}
                      className="px-2 py-1.5 border flex items-center justify-between gap-1 text-left transition-colors hover:border-[var(--accent-signal-border)]"
                      style={{
                        minHeight: isMobile || isTablet ? '36px' : '28px',
                        backgroundColor: isActivePair
                          ? 'var(--accent-signal-dim)'
                          : 'var(--bg-surface-1)',
                        borderColor: isActivePair
                          ? 'var(--accent-signal-border)'
                          : 'var(--border-hairline)',
                        borderRadius: 'var(--radius-xs)',
                      }}
                    >
                      <span className="mono-data text-[10px]" style={{ color: 'var(--text-primary)' }}>
                        {cor.label}
                      </span>
                      <span
                        className="mono-data text-[10px]"
                        style={{
                          color:
                            cor.deltaMs === null || cor.deltaMs > 1
                              ? 'var(--status-fault)'
                              : 'var(--status-active)',
                        }}
                      >
                        {cor.deltaMs === null
                          ? 'ISOLATED'
                          : cor.deltaMs > 0.5
                            ? `+${cor.deltaMs.toFixed(0)}ms`
                            : '0ms'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Multi-Path Diversity Scorecard & Clickable Primary / Backup / Tertiary Path Switcher */}
        {diversePaths && diversePaths.paths.length > 0 && (
          <div
            className="p-2.5 border flex flex-col gap-2"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="micro-label">PATH DIVERSITY SCORECARD</span>
              <span
                className="mono-data text-[10px] px-1.5 py-0.5 border"
                style={{
                  borderRadius: 'var(--radius-xs)',
                  borderColor:
                    diversePaths.diversityGrade === 'TIER-1 DISJOINT'
                      ? 'rgba(16, 185, 129, 0.4)'
                      : diversePaths.diversityGrade === 'PARTIAL DIVERSITY'
                        ? 'rgba(234, 179, 8, 0.4)'
                        : 'rgba(239, 68, 68, 0.45)',
                  color:
                    diversePaths.diversityGrade === 'TIER-1 DISJOINT'
                      ? 'var(--status-active)'
                      : diversePaths.diversityGrade === 'PARTIAL DIVERSITY'
                        ? 'var(--status-degraded)'
                        : 'var(--status-fault)',
                }}
              >
                {diversePaths.diversityGrade}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1" role="tablist" aria-label="Disjoint optical routes">
              {(['PRIMARY', 'BACKUP', 'TERTIARY'] as const).map((tierLabel, idx) => {
                const candidate = diversePaths.paths[idx];
                const active = selectedPathIndex === idx;
                const primaryMs = diversePaths.paths[0]?.operationalRttMs ?? 0;
                const delta =
                  candidate && idx > 0 ? candidate.operationalRttMs - primaryMs : null;

                return (
                  <button
                    key={tierLabel}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    disabled={!candidate}
                    onClick={() => onSelectPathIndex(idx)}
                    className="px-2 py-1.5 border text-left transition-colors disabled:opacity-35"
                    style={{
                      minHeight: isMobile || isTablet ? '44px' : '40px',
                      borderRadius: 'var(--radius-xs)',
                      borderColor: active
                        ? 'var(--accent-signal-border)'
                        : 'var(--border-hairline)',
                      backgroundColor: active
                        ? 'var(--accent-signal-dim)'
                        : 'var(--bg-surface-1)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className="mono-data text-[9px] tracking-wider"
                        style={{
                          color: active ? 'var(--accent-signal)' : 'var(--text-muted)',
                        }}
                      >
                        {tierLabel}
                      </span>
                      <span
                        className="inline-block w-2.5 h-0.5"
                        style={{
                          backgroundColor:
                            idx === 0
                              ? 'var(--accent-signal)'
                              : idx === 1
                                ? 'var(--text-primary)'
                                : 'var(--text-muted)',
                        }}
                        aria-hidden="true"
                      />
                    </div>
                    <div
                      className="mono-data text-[11px] mt-0.5"
                      style={{ color: candidate ? 'var(--text-primary)' : 'var(--text-muted)' }}
                    >
                      {candidate ? `${candidate.operationalRttMs.toFixed(1)}ms` : 'N/A'}
                    </div>
                    {delta !== null && (
                      <div className="mono-data text-[9px]" style={{ color: 'var(--text-muted)' }}>
                        +{delta.toFixed(1)}ms
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {diversePaths.backupPenaltyMs !== null && (
              <div
                className="flex items-center justify-between mono-data text-[10px] pt-1 border-t"
                style={{
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-muted)',
                }}
              >
                <span>
                  SHARED SPOFs:{' '}
                  <strong style={{ color: 'var(--text-secondary)' }}>
                    {diversePaths.sharedTransitStations.length === 0
                      ? 'NONE (0)'
                      : diversePaths.sharedTransitStations
                          .map((id) => id.toUpperCase())
                          .join(', ')}
                  </strong>
                </span>
                <span>
                  FAILOVER:{' '}
                  <strong style={{ color: 'var(--text-primary)' }}>
                    +{diversePaths.backupPenaltyMs.toFixed(1)} ms
                  </strong>
                </span>
              </div>
            )}
          </div>
        )}

        {/* Failover Comparison Delta Banner */}
        {result && failoverBaseline && failoverDeltaKm !== 0 && (
          <div
            className="px-3 py-2 border flex items-center justify-between gap-2"
            style={{
              backgroundColor: 'rgba(239, 68, 68, 0.08)',
              borderColor: 'rgba(239, 68, 68, 0.45)',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            <div>
              <div className="micro-label" style={{ color: 'var(--status-fault)' }}>
                FAILOVER REROUTE PENALTY
              </div>
              <div className="mono-data text-[11px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                Dashed red baseline bypassed on Atlas
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="mono-data text-[13px] font-medium" style={{ color: 'var(--status-fault)' }}>
                +{failoverDeltaMs.toFixed(1)} ms
              </div>
              <div className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                +{failoverDeltaKm.toLocaleString()} km
              </div>
            </div>
          </div>
        )}

        {/* Active Fault Warning */}
        {result && result.containsFaultedSegment && !avoidFaulted && !activeChokepointId && (
          <div
            className="px-3 py-2 border flex items-center justify-between gap-2"
            style={{
              backgroundColor: 'rgba(234, 179, 8, 0.08)',
              borderColor: 'rgba(234, 179, 8, 0.4)',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            <span className="mono-data text-[11px]" style={{ color: 'var(--status-degraded)' }}>
              ROUTE TRAVERSES ACTIVE FAULT CORRIDOR
            </span>
            <button
              type="button"
              onClick={onToggleAvoidFaulted}
              className="mono-data text-[10px] px-2 py-1 border shrink-0"
              style={{
                borderColor: 'rgba(234, 179, 8, 0.5)',
                color: 'var(--text-primary)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              FAILOVER
            </button>
          </div>
        )}

        {/* Physics Telemetry Results */}
        {!result ? (
          <div
            className="p-4 border mono-data text-[12px]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--status-fault)',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            {originId === destinationId
              ? 'SELECT TWO DISTINCT HUBS TO COMPUTE SUBSEA OPTICAL PATH.'
              : 'CORRIDOR ISOLATED UNDER CURRENT OUTAGE CONSTRAINTS.'}
          </div>
        ) : (
          <>
            <div className="sim-metric-grid">
              <div className="p-2.5" style={{ backgroundColor: 'var(--bg-surface-1)' }}>
                <div className="micro-label">OPTICAL PATH</div>
                <div className="mt-1 mono-data text-[16px] font-medium" style={{ color: 'var(--text-primary)' }}>
                  {result.totalDistanceKm.toLocaleString()}{' '}
                  <span className="text-[11px] text-[var(--text-secondary)]">km</span>
                </div>
                <div className="mono-data text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  {result.tortuosityRatio.toFixed(2)}× GEODESIC ({result.greatCircleKm.toLocaleString()} km)
                </div>
              </div>

              <div className="p-2.5" style={{ backgroundColor: 'var(--bg-surface-1)' }}>
                <div className="micro-label">VACUUM FLOOR</div>
                <div className="mt-1 mono-data text-[16px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {result.vacuumRttMs.toFixed(2)}{' '}
                  <span className="text-[11px] text-[var(--text-muted)]">ms</span>
                </div>
                <div className="mono-data text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  c = {Math.round(SPEED_OF_LIGHT_VACUUM_KM_S).toLocaleString()} km/s
                </div>
              </div>

              <div className="p-2.5" style={{ backgroundColor: 'var(--bg-surface-1)' }}>
                <div className="micro-label">{result.fiberProfile.shortLabel} FLOOR</div>
                <div className="mt-1 mono-data text-[16px] font-medium" style={{ color: 'var(--text-primary)' }}>
                  {result.fiberRttMs.toFixed(2)}{' '}
                  <span className="text-[11px] text-[var(--text-secondary)]">ms</span>
                </div>
                <div className="mono-data text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  n={result.fiberProfile.refractiveIndex} · {Math.round(result.fiberProfile.speedKmS).toLocaleString()} km/s
                </div>
              </div>

              <div className="p-2.5" style={{ backgroundColor: 'var(--bg-surface-1)' }}>
                <div className="micro-label">EST. OPERATIONAL RTT</div>
                <div className="mt-1 mono-data text-[16px] font-medium" style={{ color: 'var(--accent-signal)' }}>
                  {result.operationalRttMs.toFixed(2)}{' '}
                  <span className="text-[11px] text-[var(--text-secondary)]">ms</span>
                </div>
                <div className="mono-data text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  ×{OPERATIONAL_OVERHEAD_FACTOR} + {OPERATIONAL_FIXED_OVERHEAD_MS}ms EDFA
                </div>
              </div>
            </div>

            {/* RTT Propagation Budget Bar */}
            <div
              className="p-3 border"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="micro-label">RTT PROPAGATION BUDGET</span>
                <span className="mono-data text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  {(result.operationalRttMs / 2).toFixed(2)} ms ONE-WAY ·{' '}
                  {Math.round((result.subseaDistanceKm / result.totalDistanceKm) * 100)}% SUBSEA
                </span>
              </div>
              <div
                className="w-full h-2 flex overflow-hidden border"
                style={{
                  backgroundColor: 'var(--bg-surface-2)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <div style={{ width: `${vacuumSharePct}%`, backgroundColor: '#585866' }} />
                <div style={{ width: `${mediumDeltaPct}%`, backgroundColor: '#9494A3' }} />
                <div
                  style={{
                    width: `${Math.max(0, 100 - vacuumSharePct - mediumDeltaPct)}%`,
                    backgroundColor: '#FF5500',
                  }}
                />
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-3 mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block w-2 h-2" style={{ backgroundColor: '#585866' }} />
                  VACUUM ({result.vacuumRttMs.toFixed(1)}ms)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block w-2 h-2" style={{ backgroundColor: '#9494A3' }} />
                  MEDIUM (+{(result.fiberRttMs - result.vacuumRttMs).toFixed(1)}ms)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block w-2 h-2" style={{ backgroundColor: '#FF5500' }} />
                  EDFA/ROUTING (+{(result.operationalRttMs - result.fiberRttMs).toFixed(1)}ms)
                </span>
              </div>
            </div>

            {/* Precision Cumulative Distance-vs-Latency Step Chart */}
            <CumulativeLatencyChart result={result} />

            {/* Hop-by-Hop Breakdown */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="micro-label">
                  HOP-BY-HOP OPTICAL ROUTE ({result.hops.length} SEGMENTS)
                </span>
                <span className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  HIGHLIGHTED ON ATLAS
                </span>
              </div>

              <div
                className="flex flex-col border divide-y"
                style={{
                  borderColor: 'var(--border-hairline)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                {result.hops.map((hop, idx) => {
                  const fromName = getNodeDisplayName(hop.fromStationId);
                  const toName = getNodeDisplayName(hop.toStationId);
                  const fromIsBu = isBranchingUnitNode(hop.fromStationId);
                  const toIsBu = isBranchingUnitNode(hop.toStationId);

                  return (
                    <div
                      key={`${hop.fromStationId}-${hop.toStationId}-${idx}`}
                      className="p-2.5 flex flex-col gap-1.5"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-hairline)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="mono-data text-[10px] px-1 border shrink-0"
                            style={{
                              borderColor: 'var(--border-strong)',
                              color: 'var(--text-muted)',
                              borderRadius: 'var(--radius-xs)',
                            }}
                          >
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          {fromIsBu ? (
                            <span className="text-[12px] truncate" style={{ color: 'var(--text-secondary)' }}>
                              {fromName}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onInspectStation(hop.fromStationId)}
                              className="text-[12px] font-medium hover:underline truncate"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {fromName}
                            </button>
                          )}
                          <span className="mono-data text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            →
                          </span>
                          {toIsBu ? (
                            <span className="text-[12px] truncate" style={{ color: 'var(--text-secondary)' }}>
                              {toName}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onInspectStation(hop.toStationId)}
                              className="text-[12px] font-medium hover:underline truncate"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {toName}
                            </button>
                          )}
                        </div>

                        <span className="mono-data text-[11px] shrink-0" style={{ color: 'var(--text-primary)' }}>
                          {hop.distanceKm.toLocaleString()} km
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        {hop.cableId ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (hop.cableId) onInspectCable(hop.cableId);
                            }}
                            className="inline-flex items-center gap-1.5 text-[11px] hover:underline"
                            style={{ color: 'var(--accent-signal)' }}
                          >
                            <Cable size={11} />
                            <span>{hop.label}</span>
                            {hop.isFaultedSegment && (
                              <span
                                className="mono-data text-[9px] px-1 border"
                                style={{
                                  borderColor: 'rgba(239, 68, 68, 0.5)',
                                  color: 'var(--status-fault)',
                                }}
                              >
                                FAULT ZONE
                              </span>
                            )}
                          </button>
                        ) : (
                          <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                            {hop.label}
                          </span>
                        )}

                        <span className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          {hop.segmentType} · {hop.fiberRttMs.toFixed(1)} ms
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
