import { ArrowLeftRight, Cable, ShieldAlert, X } from 'lucide-react';
import { EXCHANGE_HUBS, LANDING_STATIONS, STATION_BY_ID } from '../data/stations';
import {
  OPERATIONAL_FIXED_OVERHEAD_MS,
  OPERATIONAL_OVERHEAD_FACTOR,
  SILICA_REFRACTIVE_INDEX,
  SPEED_OF_LIGHT_FIBER_KM_S,
  SPEED_OF_LIGHT_VACUUM_KM_S,
  type OpticalPathResult,
} from '../engine/opticalPhysics';
import type { Breakpoint } from '../hooks/useViewport';

interface LatencySimulatorProps {
  originId: string;
  destinationId: string;
  avoidFaulted: boolean;
  onChangeOrigin: (id: string) => void;
  onChangeDestination: (id: string) => void;
  onSwap: () => void;
  onToggleAvoidFaulted: () => void;
  result: OpticalPathResult | null;
  onInspectCable: (cableId: string) => void;
  onInspectStation: (stationId: string) => void;
  onClose?: () => void;
  breakpoint: Breakpoint;
}

const PRESET_CORRIDORS: Array<{ label: string; origin: string; dest: string }> = [
  { label: 'BOM ↔ FRA', origin: 'bom', dest: 'fra' },
  { label: 'TYO ↔ LAX', origin: 'tyo', dest: 'lax' },
  { label: 'NYC ↔ SIN', origin: 'nyc', dest: 'sin' },
  { label: 'LON ↔ SYD', origin: 'lon', dest: 'syd' },
  { label: 'LOS ↔ SAO', origin: 'los', dest: 'sao' },
];

export function LatencySimulator({
  originId,
  destinationId,
  avoidFaulted,
  onChangeOrigin,
  onChangeDestination,
  onSwap,
  onToggleAvoidFaulted,
  result,
  onInspectCable,
  onInspectStation,
  onClose,
  breakpoint,
}: LatencySimulatorProps) {
  const isMobile = breakpoint === 'mobile';
  const isTablet = breakpoint === 'tablet';

  const coastalStations = LANDING_STATIONS.filter((s) => !s.isExchangeHub);

  const vacuumSharePct = result
    ? Math.min(100, (result.vacuumRttMs / result.operationalRttMs) * 100)
    : 0;
  const silicaDeltaPct = result
    ? Math.min(
        100 - vacuumSharePct,
        ((result.fiberRttMs - result.vacuumRttMs) / result.operationalRttMs) * 100
      )
    : 0;

  return (
    <section
      aria-label="Optical Path & Latency Physics Simulator"
      className="simulator-container h-full flex flex-col border-r overflow-hidden"
      style={{
        width: isMobile ? '100%' : isTablet ? '380px' : '430px',
        backgroundColor: 'var(--bg-surface-1)',
        borderColor: 'var(--border-hairline)',
      }}
    >
      {/* Panel Header */}
      <div
        className="shrink-0 px-4 py-3 border-b flex items-center justify-between gap-2"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <div>
          <div className="micro-label">DIJKSTRA SUBSEA PHYSICS ENGINE</div>
          <h1 className="heading-lg mt-0.5">Optical Path Simulator</h1>
        </div>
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

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto meridian-scroll p-4 flex flex-col gap-4">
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

          {/* Preset Corridors */}
          <div className="flex flex-wrap gap-1 pt-1">
            {PRESET_CORRIDORS.map((preset) => {
              const active =
                (originId === preset.origin && destinationId === preset.dest) ||
                (originId === preset.dest && destinationId === preset.origin);
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    onChangeOrigin(preset.origin);
                    onChangeDestination(preset.dest);
                  }}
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

          {/* Fault-Avoidance Toggle */}
          <button
            type="button"
            onClick={onToggleAvoidFaulted}
            aria-pressed={avoidFaulted}
            className="mt-0.5 flex items-center justify-between px-2.5 py-2 border text-left"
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
              {avoidFaulted ? 'ENABLED' : 'OFF'}
            </span>
          </button>
        </div>

        {/* Physics Telemetry Results */}
        {!result ? (
          <div
            className="p-4 border mono-data text-[12px]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-muted)',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            SELECT TWO DISTINCT HUBS TO COMPUTE SUBSEA OPTICAL PATH.
          </div>
        ) : (
          <>
            {/* 4-Cell Telemetry Metric Grid (Container-Query Responsive) */}
            <div className="sim-metric-grid">
              <div className="p-2.5" style={{ backgroundColor: 'var(--bg-surface-1)' }}>
                <div className="micro-label">OPTICAL PATH</div>
                <div className="mt-1 mono-data text-[16px] font-medium" style={{ color: 'var(--text-primary)' }}>
                  {result.totalDistanceKm.toLocaleString()}{' '}
                  <span className="text-[11px] text-[var(--text-secondary)]">km</span>
                </div>
                <div className="mono-data text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  {Math.round((result.subseaDistanceKm / result.totalDistanceKm) * 100)}% SUBSEA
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
                <div className="micro-label">SILICA FIBER FLOOR</div>
                <div className="mt-1 mono-data text-[16px] font-medium" style={{ color: 'var(--text-primary)' }}>
                  {result.fiberRttMs.toFixed(2)}{' '}
                  <span className="text-[11px] text-[var(--text-secondary)]">ms</span>
                </div>
                <div className="mono-data text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  n={SILICA_REFRACTIVE_INDEX} · {Math.round(SPEED_OF_LIGHT_FIBER_KM_S).toLocaleString()} km/s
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

            {/* Latency Budget Decomposition Bar */}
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
                  {(result.operationalRttMs / 2).toFixed(2)} ms ONE-WAY
                </span>
              </div>
              <div
                className="w-full h-2 flex overflow-hidden border"
                style={{
                  backgroundColor: 'var(--bg-surface-2)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <div
                  style={{ width: `${vacuumSharePct}%`, backgroundColor: '#585866' }}
                  title={`Vacuum light limit: ${result.vacuumRttMs.toFixed(2)} ms`}
                />
                <div
                  style={{ width: `${silicaDeltaPct}%`, backgroundColor: '#9494A3' }}
                  title={`Silica glass refractive index penalty: +${(
                    result.fiberRttMs - result.vacuumRttMs
                  ).toFixed(2)} ms`}
                />
                <div
                  style={{
                    width: `${Math.max(0, 100 - vacuumSharePct - silicaDeltaPct)}%`,
                    backgroundColor: '#FF5500',
                  }}
                  title={`Repeater / dispersion / metro overhead: +${(
                    result.operationalRttMs - result.fiberRttMs
                  ).toFixed(2)} ms`}
                />
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-3 mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block w-2 h-2" style={{ backgroundColor: '#585866' }} />
                  VACUUM ({result.vacuumRttMs.toFixed(1)}ms)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block w-2 h-2" style={{ backgroundColor: '#9494A3' }} />
                  SILICA n=1.468 (+{(result.fiberRttMs - result.vacuumRttMs).toFixed(1)}ms)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block w-2 h-2" style={{ backgroundColor: '#FF5500' }} />
                  EDFA/ROUTING (+{(result.operationalRttMs - result.fiberRttMs).toFixed(1)}ms)
                </span>
              </div>
            </div>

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
                  const fromSt = STATION_BY_ID.get(hop.fromStationId);
                  const toSt = STATION_BY_ID.get(hop.toStationId);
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
                          <button
                            type="button"
                            onClick={() => onInspectStation(hop.fromStationId)}
                            className="text-[12px] font-medium hover:underline truncate"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {fromSt?.city ?? hop.fromStationId}
                          </button>
                          <span className="mono-data text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            →
                          </span>
                          <button
                            type="button"
                            onClick={() => onInspectStation(hop.toStationId)}
                            className="text-[12px] font-medium hover:underline truncate"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {toSt?.city ?? hop.toStationId}
                          </button>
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
                            {hop.cableStatus === 'FAULT' && (
                              <span
                                className="mono-data text-[9px] px-1 border"
                                style={{
                                  borderColor: 'rgba(239, 68, 68, 0.5)',
                                  color: 'var(--status-fault)',
                                }}
                              >
                                FAULT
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
