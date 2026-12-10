import { useMemo, useState } from 'react';
import { AlertTriangle, ShieldAlert } from 'lucide-react';
import { SUBSEA_CHOKEPOINTS } from '../data/chokepoints';
import { EXCHANGE_HUBS } from '../data/stations';
import type { ChokepointId, FiberProfileId } from '../data/types';
import { computeOpticalPath } from '../engine/opticalPhysics';
import type { Breakpoint } from '../hooks/useViewport';

interface LatencyMatrixProps {
  avoidFaulted: boolean;
  includePlanned: boolean;
  fiberProfile: FiberProfileId;
  activeChokepointId: ChokepointId | null;
  onToggleAvoidFaulted: () => void;
  onChangeChokepoint: (id: ChokepointId | null) => void;
  onSelectPair: (originId: string, destinationId: string) => void;
  breakpoint: Breakpoint;
}

interface MatrixCell {
  rttMs: number | null;
  deltaMs: number | null;
  isolated: boolean;
}

function getCellBackground(rttMs: number | null, deltaMs: number | null): string {
  if (rttMs === null) return 'rgba(239, 68, 68, 0.14)';
  if (deltaMs !== null && deltaMs >= 40) return 'rgba(239, 68, 68, 0.12)';
  if (rttMs < 60) return '#0C0C10';
  if (rttMs < 150) return '#121218';
  if (rttMs < 250) return '#1A1618';
  return '#221514';
}

export function LatencyMatrix({
  avoidFaulted,
  includePlanned,
  fiberProfile,
  activeChokepointId,
  onToggleAvoidFaulted,
  onChangeChokepoint,
  onSelectPair,
  breakpoint,
}: LatencyMatrixProps) {
  const [hoveredCell, setHoveredCell] = useState<{ row: string; col: string } | null>(null);
  const isMobile = breakpoint === 'mobile';
  const isTablet = breakpoint === 'tablet';

  const { grid, reroutedPairs, isolatedPairs, avgRttMs } = useMemo(() => {
    const map = new Map<string, MatrixCell>();
    let rerouted = 0;
    let isolated = 0;
    let rttSum = 0;
    let rttCount = 0;

    for (let i = 0; i < EXCHANGE_HUBS.length; i++) {
      for (let j = i + 1; j < EXCHANGE_HUBS.length; j++) {
        const a = EXCHANGE_HUBS[i];
        const b = EXCHANGE_HUBS[j];
        if (!a || !b) continue;

        const baseline =
          activeChokepointId || avoidFaulted
            ? computeOpticalPath(a.id, b.id, {
                avoidFaulted: false,
                includePlanned,
                fiberProfile,
                chokepointId: null,
              })
            : null;

        const current = computeOpticalPath(a.id, b.id, {
          avoidFaulted,
          includePlanned,
          fiberProfile,
          chokepointId: activeChokepointId,
        });

        let cell: MatrixCell;
        if (!current) {
          isolated += 1;
          cell = { rttMs: null, deltaMs: null, isolated: true };
        } else {
          rttSum += current.operationalRttMs;
          rttCount += 1;
          const delta =
            baseline && current.totalDistanceKm !== baseline.totalDistanceKm
              ? current.operationalRttMs - baseline.operationalRttMs
              : null;
          if (delta !== null && delta > 0.5) rerouted += 1;
          cell = { rttMs: current.operationalRttMs, deltaMs: delta, isolated: false };
        }

        map.set(`${a.id}:${b.id}`, cell);
        map.set(`${b.id}:${a.id}`, cell);
      }
    }

    return {
      grid: map,
      reroutedPairs: rerouted,
      isolatedPairs: isolated,
      avgRttMs: rttCount > 0 ? rttSum / rttCount : 0,
    };
  }, [avoidFaulted, includePlanned, fiberProfile, activeChokepointId]);

  const totalPairs = (EXCHANGE_HUBS.length * (EXCHANGE_HUBS.length - 1)) / 2;

  return (
    <section
      aria-label="Global Exchange Hub Optical Latency Matrix"
      className="w-full h-full flex flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
    >
      {/* Matrix Header & Live Stress Controls */}
      <div
        className="shrink-0 px-4 py-3 border-b flex flex-col gap-3"
        style={{
          backgroundColor: 'var(--bg-surface-1)',
          borderColor: 'var(--border-hairline)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="micro-label">
              ALL-PAIRS OPTICAL RTT MATRIX · {EXCHANGE_HUBS.length} HUBS ({totalPairs} CORRIDORS)
            </div>
            <h1 className="heading-xl mt-0.5">Global Latency Matrix</h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className="px-2.5 py-1 border mono-data text-[11px] flex items-center gap-2"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
                borderRadius: 'var(--radius-xs)',
                color: 'var(--text-secondary)',
              }}
            >
              <span className="micro-label">MEAN RTT</span>
              <span style={{ color: 'var(--text-primary)' }}>{avgRttMs.toFixed(1)} ms</span>
              {(reroutedPairs > 0 || isolatedPairs > 0) && (
                <>
                  <span style={{ color: 'var(--border-strong)' }}>|</span>
                  <span style={{ color: 'var(--status-fault)' }}>
                    {reroutedPairs} REROUTED{isolatedPairs > 0 ? ` · ${isolatedPairs} CUT` : ''}
                  </span>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={onToggleAvoidFaulted}
              aria-pressed={avoidFaulted}
              className="mono-data text-[10px] px-2.5 border inline-flex items-center gap-1.5"
              style={{
                minHeight: isTablet ? '44px' : isMobile ? '38px' : '32px',
                borderRadius: 'var(--radius-xs)',
                borderColor: avoidFaulted
                  ? 'var(--accent-signal-border)'
                  : 'var(--border-hairline)',
                backgroundColor: avoidFaulted
                  ? 'var(--accent-signal-dim)'
                  : 'var(--bg-canvas)',
                color: avoidFaulted ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              <AlertTriangle size={12} style={{ color: avoidFaulted ? 'var(--accent-signal)' : undefined }} />
              AVOID FAULTS
            </button>
          </div>
        </div>

        {/* Live Chokepoint Stress Selector */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="micro-label inline-flex items-center gap-1 mr-1">
            <ShieldAlert size={11} style={{ color: activeChokepointId ? 'var(--status-fault)' : 'var(--text-muted)' }} />
            STRESS TEST
          </span>
          <button
            type="button"
            onClick={() => onChangeChokepoint(null)}
            aria-pressed={activeChokepointId === null}
            className="mono-data text-[10px] px-2 border"
            style={{
              minHeight: isTablet ? '44px' : isMobile ? '36px' : '26px',
              borderRadius: 'var(--radius-xs)',
              borderColor:
                activeChokepointId === null
                  ? 'var(--accent-signal-border)'
                  : 'var(--border-hairline)',
              backgroundColor:
                activeChokepointId === null ? 'var(--accent-signal-dim)' : 'var(--bg-canvas)',
              color:
                activeChokepointId === null ? 'var(--text-primary)' : 'var(--text-secondary)',
            }}
          >
            NOMINAL
          </button>
          {SUBSEA_CHOKEPOINTS.map((cp) => {
            const active = activeChokepointId === cp.id;
            return (
              <button
                key={cp.id}
                type="button"
                onClick={() => onChangeChokepoint(active ? null : cp.id)}
                aria-pressed={active}
                className="mono-data text-[10px] px-2 border"
                style={{
                  minHeight: isTablet ? '44px' : isMobile ? '36px' : '26px',
                  borderRadius: 'var(--radius-xs)',
                  borderColor: active ? 'var(--status-fault)' : 'var(--border-hairline)',
                  backgroundColor: active ? 'rgba(239, 68, 68, 0.14)' : 'var(--bg-canvas)',
                  color: active ? 'var(--status-fault)' : 'var(--text-secondary)',
                }}
              >
                {cp.shortName}
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable Precision Matrix Grid */}
      <div
        className="flex-1 min-h-0 overflow-auto meridian-scroll p-3"
        style={{ touchAction: 'pan-x pan-y' }}
        onMouseLeave={() => setHoveredCell(null)}
      >
        <table
          className="border-collapse mono-data text-[11px]"
          style={{ minWidth: 'max-content' }}
        >
          <thead>
            <tr>
              <th
                className="sticky top-0 left-0 z-20 px-2.5 py-2 border text-left micro-label"
                style={{
                  backgroundColor: 'var(--bg-surface-1)',
                  borderColor: 'var(--border-hairline)',
                  minWidth: '88px',
                }}
              >
                HUB (ms)
              </th>
              {EXCHANGE_HUBS.map((colHub) => {
                const colHighlighted = hoveredCell?.col === colHub.id;
                return (
                  <th
                    key={colHub.id}
                    scope="col"
                    title={`${colHub.city}, ${colHub.country}`}
                    className="sticky top-0 z-10 px-2 py-2 border text-center font-medium"
                    style={{
                      minWidth: isMobile || isTablet ? '56px' : '58px',
                      backgroundColor: colHighlighted
                        ? 'var(--bg-surface-2)'
                        : 'var(--bg-surface-1)',
                      borderColor: 'var(--border-hairline)',
                      color: colHighlighted ? 'var(--accent-signal)' : 'var(--text-primary)',
                    }}
                  >
                    {colHub.id.toUpperCase()}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {EXCHANGE_HUBS.map((rowHub) => {
              const rowHighlighted = hoveredCell?.row === rowHub.id;
              return (
                <tr key={rowHub.id}>
                  <th
                    scope="row"
                    title={`${rowHub.city}, ${rowHub.country}`}
                    className="sticky left-0 z-10 px-2.5 py-1.5 border text-left font-medium whitespace-nowrap"
                    style={{
                      backgroundColor: rowHighlighted
                        ? 'var(--bg-surface-2)'
                        : 'var(--bg-surface-1)',
                      borderColor: 'var(--border-hairline)',
                      color: rowHighlighted ? 'var(--accent-signal)' : 'var(--text-primary)',
                    }}
                  >
                    <span>{rowHub.id.toUpperCase()}</span>
                    {!isMobile && (
                      <span
                        className="ml-1.5 text-[9px] font-normal"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {rowHub.countryCode}
                      </span>
                    )}
                  </th>
                  {EXCHANGE_HUBS.map((colHub) => {
                    if (rowHub.id === colHub.id) {
                      return (
                        <td
                          key={colHub.id}
                          className="border text-center"
                          style={{
                            backgroundColor: 'var(--bg-surface-1)',
                            borderColor: 'var(--border-hairline)',
                            color: 'var(--text-muted)',
                          }}
                        >
                          —
                        </td>
                      );
                    }

                    const cell = grid.get(`${rowHub.id}:${colHub.id}`);
                    const isExactHover =
                      hoveredCell?.row === rowHub.id && hoveredCell?.col === colHub.id;
                    const isCrosshair =
                      hoveredCell?.row === rowHub.id || hoveredCell?.col === colHub.id;
                    const hasSpike =
                      cell?.deltaMs !== null && cell?.deltaMs !== undefined && cell.deltaMs >= 40;

                    return (
                      <td
                        key={colHub.id}
                        className="p-0 border"
                        style={{
                          borderColor: isExactHover
                            ? 'var(--accent-signal)'
                            : 'var(--border-hairline)',
                          backgroundColor: isExactHover
                            ? 'var(--accent-signal-dim)'
                            : getCellBackground(cell?.rttMs ?? null, cell?.deltaMs ?? null),
                          outline:
                            isCrosshair && !isExactHover
                              ? '1px solid rgba(242, 242, 245, 0.08)'
                              : undefined,
                        }}
                      >
                        <button
                          type="button"
                          onMouseEnter={() =>
                            setHoveredCell({ row: rowHub.id, col: colHub.id })
                          }
                          onFocus={() =>
                            setHoveredCell({ row: rowHub.id, col: colHub.id })
                          }
                          onClick={() => onSelectPair(rowHub.id, colHub.id)}
                          aria-label={`Simulate ${rowHub.city} to ${colHub.city}: ${
                            cell?.rttMs !== null && cell?.rttMs !== undefined
                              ? `${cell.rttMs.toFixed(0)} milliseconds`
                              : 'isolated'
                          }`}
                          className="w-full flex flex-col items-center justify-center px-1"
                          style={{
                            minHeight: isMobile || isTablet ? '44px' : '36px',
                          }}
                        >
                          {cell?.isolated || cell?.rttMs === null || cell?.rttMs === undefined ? (
                            <span
                              className="text-[10px]"
                              style={{ color: 'var(--status-fault)' }}
                            >
                              CUT
                            </span>
                          ) : (
                            <>
                              <span
                                style={{
                                  color: hasSpike
                                    ? 'var(--status-fault)'
                                    : isExactHover
                                      ? 'var(--text-primary)'
                                      : 'var(--text-secondary)',
                                }}
                              >
                                {Math.round(cell.rttMs)}
                              </span>
                              {cell.deltaMs !== null && cell.deltaMs >= 10 && (
                                <span
                                  className="text-[8.5px] leading-none mt-0.5"
                                  style={{ color: 'var(--status-fault)' }}
                                >
                                  +{Math.round(cell.deltaMs)}
                                </span>
                              )}
                            </>
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Compact Legend Strip */}
      <div
        className="shrink-0 px-4 py-2 border-t flex flex-wrap items-center justify-between gap-2 mono-data text-[10px]"
        style={{
          backgroundColor: 'var(--bg-surface-1)',
          borderColor: 'var(--border-hairline)',
          color: 'var(--text-muted)',
        }}
      >
        <span>CLICK ANY CELL TO TRACE SUBSEA PATH & DIVERSITY IN SIMULATOR</span>
        <div className="flex items-center gap-3">
          <span>&lt;60ms REGIONAL</span>
          <span>60–150ms TRANSOCEANIC</span>
          <span style={{ color: 'var(--status-fault)' }}>+ms REROUTE SPIKE</span>
        </div>
      </div>
    </section>
  );
}
