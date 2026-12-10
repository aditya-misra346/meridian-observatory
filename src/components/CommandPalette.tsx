import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Cable,
  Compass,
  MapPin,
  Search,
  ShieldAlert,
  Terminal,
} from 'lucide-react';
import { SUBSEA_CABLES } from '../data/cables';
import { SUBSEA_CHOKEPOINTS } from '../data/chokepoints';
import { FAULT_EVENTS } from '../data/faults';
import { LANDING_STATIONS } from '../data/stations';
import type { ChokepointId, FaultEvent } from '../data/types';
import { formatCoordinates, parseCoordinateQuery } from '../engine/projection';

export type PaletteActionId =
  | 'toggle-3d'
  | 'lens-capacity'
  | 'open-matrix'
  | 'toggle-measure'
  | 'toggle-history'
  | 'export-png';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectCable: (cableId: string) => void;
  onSelectStation: (stationId: string) => void;
  onSelectFault: (fault: FaultEvent) => void;
  onSelectQuickRoute: (originId: string, destinationId: string) => void;
  onSelectCoordinate: (lonLat: [number, number]) => void;
  onSelectChokepoint: (chokepointId: ChokepointId) => void;
  onExecuteAction: (action: PaletteActionId) => void;
}

type SearchEntry =
  | {
      kind: 'coord';
      id: string;
      lonLat: [number, number];
      title: string;
      subtitle: string;
      meta: string;
      searchText: string;
    }
  | {
      kind: 'action';
      id: string;
      actionId: PaletteActionId;
      title: string;
      subtitle: string;
      meta: string;
      searchText: string;
    }
  | {
      kind: 'chokepoint';
      id: string;
      chokepointId: ChokepointId;
      title: string;
      subtitle: string;
      meta: string;
      searchText: string;
    }
  | {
      kind: 'route';
      id: string;
      originId: string;
      destinationId: string;
      title: string;
      subtitle: string;
      meta: string;
      searchText: string;
    }
  | {
      kind: 'cable';
      id: string;
      title: string;
      subtitle: string;
      meta: string;
      searchText: string;
    }
  | {
      kind: 'station';
      id: string;
      title: string;
      subtitle: string;
      meta: string;
      searchText: string;
    }
  | {
      kind: 'fault';
      id: string;
      fault: FaultEvent;
      title: string;
      subtitle: string;
      meta: string;
      searchText: string;
    };

const QUICK_ROUTES: SearchEntry[] = [
  {
    kind: 'route',
    id: 'qr-bom-fra',
    originId: 'bom',
    destinationId: 'fra',
    title: 'Simulate: Mumbai → Frankfurt',
    subtitle: 'Euro-India Red Sea / Cape failover corridor',
    meta: 'SIMULATOR',
    searchText: 'simulate mumbai frankfurt route latency bom fra',
  },
  {
    kind: 'route',
    id: 'qr-tyo-lax',
    originId: 'tyo',
    destinationId: 'lax',
    title: 'Simulate: Tokyo → Los Angeles',
    subtitle: 'North Pacific FASTER / JUPITER great-circle trunk',
    meta: 'SIMULATOR',
    searchText: 'simulate tokyo los angeles route latency tyo lax pacific',
  },
];

const CABLE_ENTRIES: SearchEntry[] = SUBSEA_CABLES.map((c) => ({
  kind: 'cable',
  id: c.id,
  title: c.name,
  subtitle: `${c.owners.slice(0, 3).join(', ')} · ${c.supplier}`,
  meta: `${c.designCapacityTbps} Tbps · ${c.lengthKm.toLocaleString()} km`,
  searchText: `${c.name} ${c.id} ${c.supplier} ${c.owners.join(' ')} ${c.status} ${c.rfsYear}`.toLowerCase(),
}));

const STATION_ENTRIES: SearchEntry[] = LANDING_STATIONS.map((s) => ({
  kind: 'station',
  id: s.id,
  title: `${s.city} — ${s.name}`,
  subtitle: `${s.country} (${s.countryCode}) · ${formatCoordinates(s.coordinates)}`,
  meta: s.isExchangeHub ? 'EXCHANGE HUB' : 'CLS',
  searchText: `${s.city} ${s.name} ${s.country} ${s.countryCode} ${s.coordinates[1].toFixed(2)} ${s.coordinates[0].toFixed(2)} ${
    s.isExchangeHub ? 'hub exchange' : 'landing station'
  }`.toLowerCase(),
}));

const FAULT_ENTRIES: SearchEntry[] = FAULT_EVENTS.map((f) => ({
  kind: 'fault',
  id: f.id,
  fault: f,
  title: `${f.cableName} — ${f.cause}`,
  subtitle: `${f.dateUtc.slice(0, 10)} · ${f.vesselName ?? 'Dispatch Pending'}`,
  meta: f.status,
  searchText: `${f.cableName} ${f.cause} ${f.status} ${f.vesselName ?? ''} ${f.impactSummary}`.toLowerCase(),
}));

const ACTION_ENTRIES: SearchEntry[] = [
  {
    kind: 'action',
    id: 'act-3d',
    actionId: 'toggle-3d',
    title: 'Toggle 3D Orthographic Globe',
    subtitle: 'Switch between 2D Natural Earth Atlas and 3D Globe',
    meta: 'KEY G',
    searchText: '> 3d globe orthographic projection switch map mode',
  },
  {
    kind: 'action',
    id: 'act-cap',
    actionId: 'lens-capacity',
    title: 'Toggle Capacity Heatmap Lens',
    subtitle: 'Encode global cable trunks by logarithmic Tbps throughput',
    meta: 'LENS',
    searchText: '> capacity heatmap lens tbps throughput density',
  },
  {
    kind: 'action',
    id: 'act-matrix',
    actionId: 'open-matrix',
    title: 'Open Global Latency Matrix',
    subtitle: 'All-pairs optical RTT table across global exchange hubs',
    meta: 'KEY 4',
    searchText: '> latency matrix table all pairs rtt hubs',
  },
  {
    kind: 'action',
    id: 'act-measure',
    actionId: 'toggle-measure',
    title: 'Launch Geodesic Measure Ruler',
    subtitle: 'Measure arbitrary great-circle distance, bearing, and RTT',
    meta: 'KEY M',
    searchText: '> measure ruler geodesic distance bearing latency',
  },
  {
    kind: 'action',
    id: 'act-history',
    actionId: 'toggle-history',
    title: 'Toggle Backbone RFS History Scrubber',
    subtitle: 'Scrub global subsea commissioning chronology 2016–2025',
    meta: 'KEY T',
    searchText: '> history timeline rfs chronology scrubber 2016 2025',
  },
  {
    kind: 'action',
    id: 'act-png',
    actionId: 'export-png',
    title: 'Export HiDPI Atlas PNG Snapshot',
    subtitle: 'Download current 2D/3D canvas with MERIDIAN title block',
    meta: 'EXPORT',
    searchText: '> export png snapshot screenshot image download map',
  },
];

const CHOKEPOINT_ENTRIES: SearchEntry[] = SUBSEA_CHOKEPOINTS.map((cp) => ({
  kind: 'chokepoint',
  id: cp.id,
  chokepointId: cp.id,
  title: `Stress Test: ${cp.name}`,
  subtitle: `${cp.region} · ${formatCoordinates(cp.coordinates)}`,
  meta: `R=${cp.radiusKm} km`,
  searchText: `chokepoint stress test ${cp.name} ${cp.shortName} ${cp.region} ${cp.description}`.toLowerCase(),
}));

const ALL_ENTRIES: SearchEntry[] = [
  ...ACTION_ENTRIES,
  ...CHOKEPOINT_ENTRIES,
  ...CABLE_ENTRIES,
  ...STATION_ENTRIES,
  ...FAULT_ENTRIES,
  ...QUICK_ROUTES,
];

const SECTION_LABELS: Record<SearchEntry['kind'], string> = {
  coord: 'WGS84 COORDINATE FLY-TO',
  action: 'OBSERVATORY COMMANDS',
  chokepoint: 'STRATEGIC CHOKEPOINTS',
  route: 'QUICK SIMULATIONS',
  cable: 'SUBSEA CABLES',
  station: 'EXCHANGE HUBS & CLS',
  fault: 'FAULT EVENTS',
};

const SECTION_ORDER: SearchEntry['kind'][] = [
  'coord',
  'action',
  'chokepoint',
  'route',
  'cable',
  'station',
  'fault',
];

function fuzzyScore(text: string, query: string): number {
  if (!query) return 1;
  const idx = text.indexOf(query);
  if (idx !== -1) {
    return 100 - Math.min(idx, 60);
  }
  let qi = 0;
  let consecutive = 0;
  let score = 0;
  for (let i = 0; i < text.length && qi < query.length; i++) {
    if (text[i] === query[qi]) {
      qi++;
      consecutive++;
      score += 2 + consecutive;
    } else {
      consecutive = 0;
    }
  }
  return qi === query.length ? score : 0;
}

export function CommandPalette({
  isOpen,
  onClose,
  onSelectCable,
  onSelectStation,
  onSelectFault,
  onSelectQuickRoute,
  onSelectCoordinate,
  onSelectChokepoint,
  onExecuteAction,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      previousFocusRef.current = document.activeElement as HTMLElement | null;
      setQuery('');
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (previousFocusRef.current) {
      previousFocusRef.current.focus();
      previousFocusRef.current = null;
    }
  }, [isOpen]);

  // Group matched results by category while keeping a flat index for keyboard traversal
  const { groupedSections, flatResults } = useMemo(() => {
    const q = query.trim().toLowerCase();
    let matched: SearchEntry[];

    if (!q) {
      matched = [
        ...ACTION_ENTRIES.slice(0, 4),
        ...QUICK_ROUTES,
        ...CHOKEPOINT_ENTRIES.slice(0, 2),
        ...CABLE_ENTRIES.slice(0, 5),
        ...STATION_ENTRIES.filter((s) => s.meta === 'EXCHANGE HUB').slice(0, 4),
        ...FAULT_ENTRIES.slice(0, 2),
      ];
    } else {
      const parsedCoord = parseCoordinateQuery(query);
      const scored: Array<{ entry: SearchEntry; score: number }> = [];
      if (parsedCoord) {
        scored.push({
          entry: {
            kind: 'coord',
            id: `coord-${parsedCoord[0]}-${parsedCoord[1]}`,
            lonLat: parsedCoord,
            title: `Fly to ${formatCoordinates(parsedCoord)}`,
            subtitle: 'Drop WGS84 reticle & center active 2D/3D projection',
            meta: 'FLY TO',
            searchText: q,
          },
          score: 1000,
        });
      }
      for (const entry of ALL_ENTRIES) {
        const s = fuzzyScore(entry.searchText, q);
        if (s > 0) scored.push({ entry, score: s });
      }
      scored.sort((a, b) => b.score - a.score);
      matched = scored.slice(0, 24).map((x) => x.entry);
    }

    const byKind = new Map<SearchEntry['kind'], SearchEntry[]>();
    for (const item of matched) {
      const arr = byKind.get(item.kind) ?? [];
      arr.push(item);
      byKind.set(item.kind, arr);
    }

    const sections: Array<{
      kind: SearchEntry['kind'];
      label: string;
      items: Array<{ entry: SearchEntry; flatIdx: number }>;
    }> = [];
    const flat: SearchEntry[] = [];

    for (const kind of SECTION_ORDER) {
      const list = byKind.get(kind);
      if (!list || list.length === 0) continue;
      const indexed = list.map((entry) => {
        const flatIdx = flat.length;
        flat.push(entry);
        return { entry, flatIdx };
      });
      sections.push({
        kind,
        label: SECTION_LABELS[kind],
        items: indexed,
      });
    }

    return { groupedSections: sections, flatResults: flat };
  }, [query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-cmd-index="${activeIndex}"]`
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  // Strict keyboard focus trap inside Command Palette modal
  useEffect(() => {
    if (!isOpen) return;
    const handleTrap = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const root = dialogRef.current;
      if (!root) return;
      const focusables = Array.from(
        root.querySelectorAll<HTMLElement>(
          'input, button:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!first || !last) return;

      if (e.shiftKey) {
        if (document.activeElement === first || !root.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (document.activeElement === last || !root.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handleTrap);
    return () => window.removeEventListener('keydown', handleTrap);
  }, [isOpen]);

  if (!isOpen) return null;

  const commitEntry = (entry: SearchEntry) => {
    if (entry.kind === 'coord') {
      onSelectCoordinate(entry.lonLat);
    } else if (entry.kind === 'action') {
      onExecuteAction(entry.actionId);
    } else if (entry.kind === 'chokepoint') {
      onSelectChokepoint(entry.chokepointId);
    } else if (entry.kind === 'cable') {
      onSelectCable(entry.id);
    } else if (entry.kind === 'station') {
      onSelectStation(entry.id);
    } else if (entry.kind === 'fault') {
      onSelectFault(entry.fault);
    } else {
      onSelectQuickRoute(entry.originId, entry.destinationId);
    }
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) =>
        flatResults.length === 0 ? 0 : (prev + 1) % flatResults.length
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        flatResults.length === 0 ? 0 : (prev - 1 + flatResults.length) % flatResults.length
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = flatResults[activeIndex];
      if (target) commitEntry(target);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center px-3 pt-[10vh]"
      style={{ backgroundColor: 'rgba(9, 9, 11, 0.72)' }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Global subsea observatory search"
    >
      <div
        ref={dialogRef}
        className="w-full max-w-[620px] border overflow-hidden flex flex-col"
        style={{
          backgroundColor: 'var(--bg-surface-2)',
          borderColor: 'var(--border-strong)',
          borderRadius: 'var(--radius-sm)',
          maxHeight: '72dvh',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Row */}
        <div
          className="flex items-center gap-2.5 px-3.5 border-b"
          style={{
            height: '48px',
            borderColor: 'var(--border-hairline)',
            backgroundColor: 'var(--bg-surface-1)',
          }}
        >
          <Search size={16} strokeWidth={1.75} style={{ color: 'var(--accent-signal)' }} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search subsea cables, landing stations, countries, coordinates, or faults..."
            aria-label="Search cables, landing stations, countries, coordinates, or faults"
            className="flex-1 bg-transparent border-0 outline-none text-[14px] placeholder:text-[var(--text-muted)]"
            style={{ color: 'var(--text-primary)' }}
          />
          <button
            type="button"
            onClick={onClose}
            className="mono-data text-[10px] px-1.5 py-0.5 border"
            style={{
              borderColor: 'var(--border-strong)',
              color: 'var(--text-muted)',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            ESC
          </button>
        </div>

        {/* Grouped Results List */}
        <div ref={listRef} className="flex-1 overflow-y-auto meridian-scroll py-1">
          {flatResults.length === 0 ? (
            <div
              className="px-4 py-8 text-center mono-data text-[12px]"
              style={{ color: 'var(--text-muted)' }}
            >
              NO MATCHING SUBSEA INFRASTRUCTURE FOUND FOR "{query.toUpperCase()}"
            </div>
          ) : (
            groupedSections.map((section) => (
              <div key={section.kind} className="mb-1">
                <div
                  className="px-3.5 py-1.5 micro-label sticky top-0"
                  style={{ backgroundColor: 'var(--bg-surface-2)' }}
                >
                  {section.label}
                </div>
                {section.items.map(({ entry, flatIdx }) => {
                  const selected = flatIdx === activeIndex;
                  return (
                    <button
                      key={`${entry.kind}-${entry.id}`}
                      type="button"
                      data-cmd-index={flatIdx}
                      onMouseEnter={() => setActiveIndex(flatIdx)}
                      onClick={() => commitEntry(entry)}
                      className="w-full px-3.5 py-2 flex items-center justify-between gap-3 text-left border-l-2 transition-colors"
                      style={{
                        backgroundColor: selected ? 'var(--bg-surface-3)' : 'transparent',
                        borderLeftColor: selected ? 'var(--accent-signal)' : 'transparent',
                      }}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {entry.kind === 'coord' ? (
                          <Compass size={14} style={{ color: 'var(--accent-signal)' }} className="shrink-0" />
                        ) : entry.kind === 'action' ? (
                          <Terminal size={14} style={{ color: 'var(--accent-signal)' }} className="shrink-0" />
                        ) : entry.kind === 'chokepoint' ? (
                          <ShieldAlert size={14} style={{ color: 'var(--status-fault)' }} className="shrink-0" />
                        ) : entry.kind === 'cable' ? (
                          <Cable size={14} style={{ color: 'var(--accent-signal)' }} className="shrink-0" />
                        ) : entry.kind === 'station' ? (
                          <MapPin size={14} style={{ color: 'var(--text-secondary)' }} className="shrink-0" />
                        ) : entry.kind === 'fault' ? (
                          <AlertTriangle size={14} style={{ color: 'var(--status-fault)' }} className="shrink-0" />
                        ) : (
                          <Activity size={14} style={{ color: 'var(--accent-signal)' }} className="shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div
                            className="text-[13px] font-medium truncate"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {entry.title}
                          </div>
                          <div
                            className="mono-data text-[11px] truncate"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {entry.subtitle}
                          </div>
                        </div>
                      </div>
                      <span
                        className="mono-data text-[11px] shrink-0"
                        style={{
                          color:
                            entry.kind === 'fault'
                              ? 'var(--status-fault)'
                              : entry.kind === 'route'
                                ? 'var(--accent-signal)'
                                : 'var(--text-secondary)',
                        }}
                      >
                        {entry.meta}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {/* Footer Keyboard Legend */}
        <div
          className="px-3.5 py-2 border-t flex items-center justify-between mono-data text-[10px]"
          style={{
            backgroundColor: 'var(--bg-surface-1)',
            borderColor: 'var(--border-hairline)',
            color: 'var(--text-muted)',
          }}
        >
          <span>↑↓ NAVIGATE · ↵ SELECT & FLY · TAB FOCUS TRAP</span>
          <span>{flatResults.length} INDEXED</span>
        </div>
      </div>
    </div>
  );
}
