import { useMemo, useState } from 'react';
import { Anchor, ArrowDown, ArrowUp, ArrowUpRight, Download, Search } from 'lucide-react';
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
type CauseFilter = 'ALL' | FaultCause;
type SortField = 'dateUtc' | 'cableName' | 'cause' | 'depthMeters' | 'status';

const STATUS_LABEL: Record<FaultStatus, string> = {
  CABLE_SHIP_ON_SITE: 'SHIP ON SITE',
  INVESTIGATING: 'INVESTIGATING',
  REPAIRED: 'REPAIRED',
};

const CAUSE_META: Record<FaultCause, { label: string; color: string }> = {
  ANCHOR_DRAG: { label: 'ANCHOR DRAG', color: '#EF4444' },
  SEISMIC_SLUMP: { label: 'SEISMIC SLUMP', color: '#FF5500' },
  SHUNT_FAULT: { label: 'SHUNT FAULT', color: '#EAB308' },
  FISHING_TRAWL: { label: 'FISHING TRAWL', color: '#9494A3' },
  SCHEDULED_MAINTENANCE: { label: 'MAINTENANCE', color: '#6366F1' },
};

function classifyDepth(depthMeters: number): string {
  if (depthMeters < 200) return 'SHALLOW <200m';
  if (depthMeters <= 3000) return 'SLOPE';
  return 'ABYSSAL >3,000m';
}

export function FaultLedger({
  onLocateFault,
  onInspectCable,
  breakpoint,
}: FaultLedgerProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [causeFilter, setCauseFilter] = useState<CauseFilter>('ALL');
  const [selectedTimelineId, setSelectedTimelineId] = useState<string | null>(null);
  const [searchText, setSearchText] = useState('');
  const [sortField, setSortField] = useState<SortField>('dateUtc');
  const [sortAsc, setSortAsc] = useState(false);

  const isMobile = breakpoint === 'mobile';
  const isTablet = breakpoint === 'tablet';

  const activeEvents = useMemo(
    () => FAULT_EVENTS.filter((f) => f.status !== 'REPAIRED'),
    []
  );
  const activeCount = activeEvents.length;
  const repairedCount = FAULT_EVENTS.length - activeCount;

  // Timeline axis mapping across indexed UTC dates
  const timelinePoints = useMemo(() => {
    const times = FAULT_EVENTS.map((f) => Date.parse(f.dateUtc));
    const minT = Math.min(...times);
    const maxT = Math.max(...times);
    const span = Math.max(maxT - minT, 1);
    return FAULT_EVENTS.map((ev) => ({
      event: ev,
      pct: 4 + ((Date.parse(ev.dateUtc) - minT) / span) * 92,
    }));
  }, []);

  const causeDistribution = useMemo(() => {
    const counts = new Map<FaultCause, number>();
    for (const ev of FAULT_EVENTS) {
      counts.set(ev.cause, (counts.get(ev.cause) ?? 0) + 1);
    }
    return (Object.keys(CAUSE_META) as FaultCause[]).map((cause) => {
      const count = counts.get(cause) ?? 0;
      return {
        cause,
        count,
        pct: Math.round((count / FAULT_EVENTS.length) * 100),
        ...CAUSE_META[cause],
      };
    });
  }, []);

  const filteredAndSorted = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const list = FAULT_EVENTS.filter((ev) => {
      if (selectedTimelineId && ev.id !== selectedTimelineId) return false;
      if (statusFilter === 'ACTIVE' && ev.status === 'REPAIRED') return false;
      if (statusFilter === 'REPAIRED' && ev.status !== 'REPAIRED') return false;
      if (causeFilter !== 'ALL' && ev.cause !== causeFilter) return false;
      if (q) {
        const hay = `${ev.cableName} ${ev.vesselName ?? ''} ${ev.cause} ${ev.impactSummary}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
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
  }, [statusFilter, causeFilter, selectedTimelineId, searchText, sortField, sortAsc]);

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

  const triggerDownload = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = () => {
    const headers = [
      'id',
      'dateUtc',
      'cableId',
      'cableName',
      'cause',
      'status',
      'depthMeters',
      'longitude',
      'latitude',
      'vesselName',
      'impactSummary',
    ];
    const esc = (v: string | number | undefined) =>
      `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = filteredAndSorted.map((ev) =>
      [
        ev.id,
        ev.dateUtc,
        ev.cableId,
        ev.cableName,
        ev.cause,
        ev.status,
        ev.depthMeters,
        ev.coordinates[0],
        ev.coordinates[1],
        ev.vesselName ?? '',
        ev.impactSummary,
      ]
        .map(esc)
        .join(',')
    );
    const stamp = new Date().toISOString().slice(0, 10);
    triggerDownload(
      `meridian-fault-ledger-${stamp}.csv`,
      [headers.join(','), ...rows].join('\n'),
      'text/csv;charset=utf-8'
    );
  };

  const handleExportJson = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    triggerDownload(
      `meridian-fault-ledger-${stamp}.json`,
      JSON.stringify(
        {
          observatory: 'MERIDIAN',
          exportedAtUtc: new Date().toISOString(),
          count: filteredAndSorted.length,
          events: filteredAndSorted,
        },
        null,
        2
      ),
      'application/json;charset=utf-8'
    );
  };

  return (
    <section
      aria-label="Subsea Cable Fault & Outage Ledger"
      className="w-full h-full flex flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
    >
      {/* Ledger Header, Active Fleet Strip, Timeline & Filters */}
      <div
        className="shrink-0 px-4 py-3 border-b flex flex-col gap-3"
        style={{
          backgroundColor: 'var(--bg-surface-1)',
          borderColor: 'var(--border-hairline)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="micro-label">GLOBAL SUBSEA TELEMETRY LOG</div>
            <h1 className="heading-xl mt-0.5">Fault & Outage Ledger</h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className="flex items-center gap-2 px-2.5 border"
              style={{
                height: isTablet ? '44px' : isMobile ? '40px' : '32px',
                minWidth: isMobile ? '100%' : '200px',
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              <Search size={13} style={{ color: 'var(--text-muted)' }} />
              <input
                type="text"
                value={searchText}
                onChange={(e) => {
                  setSelectedTimelineId(null);
                  setSearchText(e.target.value);
                }}
                placeholder="Filter cable or vessel..."
                aria-label="Filter faults by cable or vessel name"
                className="flex-1 bg-transparent border-0 outline-none text-[12px] placeholder:text-[var(--text-muted)]"
                style={{ color: 'var(--text-primary)' }}
              />
            </div>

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
                  { key: 'ACTIVE', label: `ACTIVE (${activeCount})` },
                  { key: 'REPAIRED', label: `REPAIRED (${repairedCount})` },
                ] as const
              ).map((tab) => {
                const active = statusFilter === tab.key && !selectedTimelineId;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => {
                      setSelectedTimelineId(null);
                      setStatusFilter(tab.key);
                    }}
                    aria-pressed={active}
                    className="mono-data text-[11px] px-2.5 tracking-wider transition-colors"
                    style={{
                      minHeight: isTablet ? '44px' : isMobile ? '36px' : '26px',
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

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleExportCsv}
                aria-label="Export filtered fault ledger as CSV"
                className="mono-data text-[10px] px-2.5 border inline-flex items-center gap-1.5 transition-colors hover:border-[var(--border-strong)]"
                style={{
                  minHeight: isTablet ? '44px' : isMobile ? '36px' : '32px',
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-secondary)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                <Download size={12} />
                CSV
              </button>
              <button
                type="button"
                onClick={handleExportJson}
                aria-label="Export filtered fault ledger as JSON"
                className="mono-data text-[10px] px-2.5 border inline-flex items-center gap-1.5 transition-colors hover:border-[var(--border-strong)]"
                style={{
                  minHeight: isTablet ? '44px' : isMobile ? '36px' : '32px',
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-secondary)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                <Download size={12} />
                JSON
              </button>
            </div>
          </div>
        </div>

        {/* Active Cable-Ship Dispatch Strip (Single-row horizontal scroll on Mobile) */}
        <div
          className={
            isMobile
              ? 'flex items-center gap-2 overflow-x-auto flex-nowrap pb-1 meridian-scroll'
              : 'flex flex-wrap items-center gap-2'
          }
        >
          <span className="micro-label inline-flex items-center gap-1.5 mr-1 shrink-0">
            <Anchor size={11} style={{ color: 'var(--status-fault)' }} />
            ACTIVE FLEET
          </span>
          {activeEvents.map((ev) => (
            <button
              key={ev.id}
              type="button"
              onClick={() => onLocateFault(ev)}
              className="inline-flex items-center gap-2 px-2 py-1 border text-left transition-colors hover:border-[var(--accent-signal-border)] shrink-0 whitespace-nowrap"
              style={{
                minHeight: isMobile ? '36px' : undefined,
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              <span
                className="inline-block w-1.5 h-1.5 rounded-full"
                style={{
                  backgroundColor:
                    ev.status === 'INVESTIGATING' ? 'var(--status-degraded)' : 'var(--status-fault)',
                }}
              />
              <span className="mono-data text-[11px]" style={{ color: 'var(--text-primary)' }}>
                {ev.vesselName ?? 'DISPATCH'}
              </span>
              <span className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                {ev.cableName.split(' ')[0]} · -{ev.depthMeters}m
              </span>
              <ArrowUpRight size={11} style={{ color: 'var(--accent-signal)' }} />
            </button>
          ))}
        </div>

        {/* Chronological Incident Timeline Strip (Accessible on Desktop, Tablet & compact Mobile rail) */}
        <div
          className="px-3 border flex items-center gap-2.5"
          style={{
            height: isMobile ? '36px' : '44px',
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-hairline)',
            borderRadius: 'var(--radius-xs)',
          }}
        >
          <span className="micro-label shrink-0">{isMobile ? 'MAY' : 'MAY 2026'}</span>
          <div className="relative flex-1 h-full flex items-center">
            <div
              className="w-full h-px"
              style={{ backgroundColor: 'var(--border-strong)' }}
              aria-hidden="true"
            />
            {timelinePoints.map(({ event, pct }) => {
              const isSelected = selectedTimelineId === event.id;
              const isActive = event.status !== 'REPAIRED';
              return (
                <button
                  key={event.id}
                  type="button"
                  onClick={() =>
                    setSelectedTimelineId((prev) => (prev === event.id ? null : event.id))
                  }
                  title={`${event.dateUtc.slice(0, 10)} · ${event.cableName} (${event.cause})`}
                  aria-label={`Filter to ${event.cableName} incident on ${event.dateUtc.slice(0, 10)}`}
                  aria-pressed={isSelected}
                  className="absolute -translate-x-1/2 w-6 h-6 flex items-center justify-center"
                  style={{ left: `${pct}%` }}
                >
                  <span
                    className="block rounded-full transition-transform"
                    style={{
                      width: isSelected ? '10px' : '7px',
                      height: isSelected ? '10px' : '7px',
                      backgroundColor: isActive ? 'var(--status-fault)' : 'var(--status-active)',
                      outline: isSelected ? '1px solid var(--text-primary)' : 'none',
                      outlineOffset: '2px',
                    }}
                  />
                </button>
              );
            })}
          </div>
          <span className="micro-label shrink-0">{isMobile ? 'DEC' : 'DEC 2026'}</span>
          {selectedTimelineId && (
            <button
              type="button"
              onClick={() => setSelectedTimelineId(null)}
              className="mono-data text-[10px] px-1.5 py-0.5 border shrink-0"
              style={{
                borderColor: 'var(--border-strong)',
                color: 'var(--text-secondary)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              ALL
            </button>
          )}
        </div>

        {/* Segmented Cause Distribution Bar + Cause Filter Chips */}
        <div className="flex flex-col gap-2">
          <div
            className="w-full h-1.5 flex overflow-hidden border"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
            }}
            aria-hidden="true"
          >
            {causeDistribution.map((seg) => (
              <div
                key={seg.cause}
                style={{
                  width: `${(seg.count / FAULT_EVENTS.length) * 100}%`,
                  backgroundColor: seg.color,
                  opacity: causeFilter === 'ALL' || causeFilter === seg.cause ? 0.9 : 0.2,
                }}
              />
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setSelectedTimelineId(null);
                setCauseFilter('ALL');
              }}
              aria-pressed={causeFilter === 'ALL'}
              className="mono-data text-[10px] px-2 py-1 border"
              style={{
                minHeight: isTablet ? '44px' : undefined,
                borderRadius: 'var(--radius-xs)',
                borderColor:
                  causeFilter === 'ALL' ? 'var(--accent-signal-border)' : 'var(--border-hairline)',
                backgroundColor:
                  causeFilter === 'ALL' ? 'var(--accent-signal-dim)' : 'var(--bg-canvas)',
                color: causeFilter === 'ALL' ? 'var(--text-primary)' : 'var(--text-muted)',
              }}
            >
              ALL CAUSES
            </button>
            {causeDistribution.map((seg) => {
              const active = causeFilter === seg.cause;
              return (
                <button
                  key={seg.cause}
                  type="button"
                  onClick={() => {
                    setSelectedTimelineId(null);
                    setCauseFilter(active ? 'ALL' : seg.cause);
                  }}
                  aria-pressed={active}
                  className="mono-data text-[10px] px-2 py-1 border inline-flex items-center gap-1.5"
                  style={{
                    minHeight: isTablet ? '44px' : undefined,
                    borderRadius: 'var(--radius-xs)',
                    borderColor: active ? 'var(--border-strong)' : 'var(--border-hairline)',
                    backgroundColor: active ? 'var(--bg-surface-2)' : 'var(--bg-canvas)',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                >
                  <span
                    className="inline-block w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: seg.color }}
                  />
                  <span>{seg.label}</span>
                  <span style={{ color: 'var(--text-muted)' }}>
                    {seg.count} ({seg.pct}%)
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Responsive Table or Mobile Ledger Cards */}
      <div className="flex-1 overflow-auto meridian-scroll">
        {filteredAndSorted.length === 0 ? (
          <div
            className="p-8 text-center mono-data text-[12px]"
            style={{ color: 'var(--text-muted)' }}
          >
            NO INCIDENTS MATCH CURRENT FILTER CRITERIA.
          </div>
        ) : isMobile ? (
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
                      color: CAUSE_META[ev.cause].color,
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
                  <div className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    -{ev.depthMeters.toLocaleString()}m ({classifyDepth(ev.depthMeters)}) ·{' '}
                    {ev.vesselName ?? 'PENDING'}
                  </div>
                  <button
                    type="button"
                    onClick={() => onLocateFault(ev)}
                    className="mono-data text-[11px] px-3 min-h-[40px] inline-flex items-center gap-1.5 border shrink-0"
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
                        color: CAUSE_META[ev.cause].color,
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
                      {classifyDepth(ev.depthMeters)}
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
