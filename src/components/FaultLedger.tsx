import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpRight } from 'lucide-react';
import { FAULT_EVENTS } from '../data/faults';
import type { FaultCause, FaultEvent, FaultStatus } from '../data/types';
import { formatCoordinates } from '../engine/projection';
import type { Breakpoint } from '../hooks/useViewport';

interface FaultLedgerProps {
  onLocateFault: (fault: FaultEvent) => void;
  onInspectCable: (cableId: string) => void;
  breakpoint: Breakpoint;
}

type StatusFilter = 'ALL' | 'ACTIVE' | 'REPAIRED';
type SortField = 'dateUtc' | 'cableName' | 'cause' | 'depthMeters' | 'status';

const STATUS_LABEL: Record<FaultStatus, string> = {
  CABLE_SHIP_ON_SITE: 'SHIP ON SITE',
  INVESTIGATING: 'INVESTIGATING',
  REPAIRED: 'REPAIRED',
};

const CAUSE_COLOR: Record<FaultCause, string> = {
  ANCHOR_DRAG: 'var(--status-fault)',
  SEISMIC_SLUMP: 'var(--status-fault)',
  SHUNT_FAULT: 'var(--status-degraded)',
  FISHING_TRAWL: 'var(--status-degraded)',
  SCHEDULED_MAINTENANCE: 'var(--status-planned)',
};

export function FaultLedger({
  onLocateFault,
  onInspectCable,
  breakpoint,
}: FaultLedgerProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [sortField, setSortField] = useState<SortField>('dateUtc');
  const [sortAsc, setSortAsc] = useState(false);

  const isMobile = breakpoint === 'mobile';
  const isTablet = breakpoint === 'tablet';

  const activeCount = useMemo(
    () => FAULT_EVENTS.filter((f) => f.status !== 'REPAIRED').length,
    []
  );
  const repairedCount = FAULT_EVENTS.length - activeCount;

  const filteredAndSorted = useMemo(() => {
    const list = FAULT_EVENTS.filter((ev) => {
      if (statusFilter === 'ACTIVE') return ev.status !== 'REPAIRED';
      if (statusFilter === 'REPAIRED') return ev.status === 'REPAIRED';
      return true;
    });

    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortField === 'depthMeters') {
        cmp = a.depthMeters - b.depthMeters;
      } else {
        cmp = a[sortField].localeCompare(b[sortField]);
      }
      return sortAsc ? cmp : -cmp;
    });
  }, [statusFilter, sortField, sortAsc]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc((prev) => !prev);
    } else {
      setSortField(field);
      setSortAsc(field === 'cableName' || field === 'cause');
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) return null;
    return sortAsc ? <ArrowUp size={11} /> : <ArrowDown size={11} />;
  };

  return (
    <section
      aria-label="Subsea Cable Fault & Outage Ledger"
      className="w-full h-full flex flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
    >
      {/* Ledger Header & Filters */}
      <div
        className="shrink-0 px-4 py-3 border-b flex flex-wrap items-center justify-between gap-3"
        style={{
          backgroundColor: 'var(--bg-surface-1)',
          borderColor: 'var(--border-hairline)',
        }}
      >
        <div>
          <div className="micro-label">GLOBAL SUBSEA TELEMETRY LOG</div>
          <h1 className="heading-xl mt-0.5">Fault & Outage Ledger</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="flex items-center gap-1 p-1 border"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
              borderRadius: 'var(--radius-xs)',
            }}
            role="group"
            aria-label="Filter faults by status"
          >
            {(
              [
                { key: 'ALL', label: `ALL (${FAULT_EVENTS.length})` },
                { key: 'ACTIVE', label: `ACTIVE FAULTS (${activeCount})` },
                { key: 'REPAIRED', label: `REPAIRED (${repairedCount})` },
              ] as const
            ).map((tab) => {
              const active = statusFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setStatusFilter(tab.key)}
                  aria-pressed={active}
                  className="mono-data text-[11px] px-2.5 tracking-wider transition-colors"
                  style={{
                    minHeight: isMobile || isTablet ? '36px' : '28px',
                    borderRadius: 'var(--radius-xs)',
                    backgroundColor: active ? 'var(--accent-signal-dim)' : 'transparent',
                    border: active
                      ? '1px solid var(--accent-signal-border)'
                      : '1px solid transparent',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Responsive Table (Desktop/Tablet) or Stacked Precision Ledger Cards (Mobile) */}
      <div className="flex-1 overflow-auto meridian-scroll">
        {isMobile ? (
          <div
            className="flex flex-col divide-y"
            style={{ borderColor: 'var(--border-hairline)' }}
          >
            {filteredAndSorted.map((ev) => (
              <article
                key={ev.id}
                className="p-3.5 flex flex-col gap-2"
                style={{
                  backgroundColor: 'var(--bg-surface-1)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="mono-data text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {ev.dateUtc.replace('T', ' ').slice(0, 16)} UTC
                  </span>
                  <span
                    className="inline-flex items-center gap-1.5 mono-data text-[10px] px-1.5 py-0.5 border"
                    style={{
                      borderColor: 'var(--border-strong)',
                      color:
                        ev.status === 'REPAIRED'
                          ? 'var(--status-active)'
                          : 'var(--status-fault)',
                      borderRadius: 'var(--radius-xs)',
                    }}
                  >
                    <span
                      className="inline-block w-1.5 h-1.5 rounded-full"
                      style={{
                        backgroundColor:
                          ev.status === 'REPAIRED'
                            ? 'var(--status-active)'
                            : 'var(--status-fault)',
                      }}
                    />
                    {STATUS_LABEL[ev.status]}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onInspectCable(ev.cableId)}
                    className="text-[14px] font-medium text-left hover:underline"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {ev.cableName}
                  </button>
                  <span
                    className="mono-data text-[10px] px-1.5 py-0.5 border shrink-0"
                    style={{
                      borderColor: 'var(--border-hairline)',
                      color: CAUSE_COLOR[ev.cause],
                      borderRadius: 'var(--radius-xs)',
                    }}
                  >
                    {ev.cause}
                  </span>
                </div>

                <p className="text-[12px] m-0" style={{ color: 'var(--text-secondary)' }}>
                  {ev.impactSummary}
                </p>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <div className="mono-data text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    -{ev.depthMeters.toLocaleString()} m · {ev.vesselName ?? 'PENDING'}
                  </div>
                  <button
                    type="button"
                    onClick={() => onLocateFault(ev)}
                    className="mono-data text-[11px] px-3 min-h-[40px] inline-flex items-center gap-1.5 border"
                    style={{
                      backgroundColor: 'var(--bg-surface-2)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-primary)',
                      borderRadius: 'var(--radius-xs)',
                    }}
                  >
                    LOCATE <ArrowUpRight size={12} style={{ color: 'var(--accent-signal)' }} />
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <table className="w-full border-collapse text-left">
            <thead
              className="sticky top-0 z-10 border-b"
              style={{
                backgroundColor: 'var(--bg-surface-1)',
                borderColor: 'var(--border-hairline)',
              }}
            >
              <tr>
                <th className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('dateUtc')}
                    className="micro-label inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
                  >
                    UTC DATE {renderSortIcon('dateUtc')}
                  </button>
                </th>
                <th className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('cableName')}
                    className="micro-label inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
                  >
                    CABLE SYSTEM {renderSortIcon('cableName')}
                  </button>
                </th>
                <th className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('cause')}
                    className="micro-label inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
                  >
                    CAUSE TAG {renderSortIcon('cause')}
                  </button>
                </th>
                <th className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('depthMeters')}
                    className="micro-label inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
                  >
                    SEABED DEPTH {renderSortIcon('depthMeters')}
                  </button>
                </th>
                <th className="px-4 py-2.5">
                  <span className="micro-label">REPAIR VESSEL</span>
                </th>
                <th className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('status')}
                    className="micro-label inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
                  >
                    STATUS {renderSortIcon('status')}
                  </button>
                </th>
                <th className="px-4 py-2.5 text-right">
                  <span className="micro-label">ATLAS</span>
                </th>
              </tr>
            </thead>
            <tbody
              className="divide-y"
              style={{ borderColor: 'var(--border-hairline)' }}
            >
              {filteredAndSorted.map((ev) => (
                <tr
                  key={ev.id}
                  className="transition-colors hover:bg-[var(--bg-surface-2)]"
                  style={{ borderColor: 'var(--border-hairline)' }}
                >
                  <td className="px-4 py-3 align-top whitespace-nowrap">
                    <div className="mono-data text-[12px]" style={{ color: 'var(--text-primary)' }}>
                      {ev.dateUtc.slice(0, 10)}
                    </div>
                    <div className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      {ev.dateUtc.slice(11, 16)} UTC
                    </div>
                  </td>
                  <td className="px-4 py-3 align-top max-w-[340px]">
                    <button
                      type="button"
                      onClick={() => onInspectCable(ev.cableId)}
                      className="text-[13px] font-medium hover:underline text-left"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {ev.cableName}
                    </button>
                    <p
                      className="mt-1 text-[12px] leading-snug m-0"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {ev.impactSummary}
                    </p>
                  </td>
                  <td className="px-4 py-3 align-top whitespace-nowrap">
                    <span
                      className="mono-data text-[10px] px-2 py-0.5 border inline-block"
                      style={{
                        backgroundColor: 'var(--bg-surface-1)',
                        borderColor: 'var(--border-hairline)',
                        color: CAUSE_COLOR[ev.cause],
                        borderRadius: 'var(--radius-xs)',
                      }}
                    >
                      {ev.cause}
                    </span>
                  </td>
                  <td className="px-4 py-3 align-top whitespace-nowrap">
                    <div className="mono-data text-[12px]" style={{ color: 'var(--text-primary)' }}>
                      -{ev.depthMeters.toLocaleString()} m
                    </div>
                    <div className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      {formatCoordinates(ev.coordinates)}
                    </div>
                  </td>
                  <td className="px-4 py-3 align-top whitespace-nowrap">
                    <span className="mono-data text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      {ev.vesselName ?? 'UNASSIGNED'}
                    </span>
                  </td>
                  <td className="px-4 py-3 align-top whitespace-nowrap">
                    <span
                      className="inline-flex items-center gap-1.5 mono-data text-[10px] px-2 py-0.5 border"
                      style={{
                        borderColor: 'var(--border-hairline)',
                        backgroundColor: 'var(--bg-surface-1)',
                        color:
                          ev.status === 'REPAIRED'
                            ? 'var(--status-active)'
                            : ev.status === 'INVESTIGATING'
                              ? 'var(--status-degraded)'
                              : 'var(--status-fault)',
                        borderRadius: 'var(--radius-xs)',
                      }}
                    >
                      <span
                        className="inline-block w-1.5 h-1.5 rounded-full"
                        style={{
                          backgroundColor:
                            ev.status === 'REPAIRED'
                              ? 'var(--status-active)'
                              : ev.status === 'INVESTIGATING'
                                ? 'var(--status-degraded)'
                                : 'var(--status-fault)',
                        }}
                      />
                      {STATUS_LABEL[ev.status]}
                    </span>
                  </td>
                  <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onLocateFault(ev)}
                      className="mono-data text-[11px] px-2.5 inline-flex items-center gap-1 border transition-colors hover:border-[var(--accent-signal-border)]"
                      style={{
                        minHeight: isTablet ? '40px' : '28px',
                        backgroundColor: 'var(--bg-surface-2)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-primary)',
                        borderRadius: 'var(--radius-xs)',
                      }}
                    >
                      LOCATE <ArrowUpRight size={12} style={{ color: 'var(--accent-signal)' }} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
