import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Cable, MapPin, Search } from 'lucide-react';
import { SUBSEA_CABLES } from '../data/cables';
import { FAULT_EVENTS } from '../data/faults';
import { LANDING_STATIONS } from '../data/stations';
import type { FaultEvent } from '../data/types';
import { formatCoordinates } from '../engine/projection';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectCable: (cableId: string) => void;
  onSelectStation: (stationId: string) => void;
  onSelectFault: (fault: FaultEvent) => void;
}

type SearchEntry =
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

const ALL_ENTRIES: SearchEntry[] = [
  ...SUBSEA_CABLES.map((c) => ({
    kind: 'cable' as const,
    id: c.id,
    title: c.name,
    subtitle: `${c.owners.slice(0, 3).join(', ')} · ${c.supplier}`,
    meta: `${c.designCapacityTbps} Tbps · ${c.lengthKm.toLocaleString()} km`,
    searchText: `${c.name} ${c.id} ${c.supplier} ${c.owners.join(' ')} ${c.status} ${c.rfsYear}`.toLowerCase(),
  })),
  ...LANDING_STATIONS.map((s) => ({
    kind: 'station' as const,
    id: s.id,
    title: `${s.city} — ${s.name}`,
    subtitle: `${s.country} (${s.countryCode}) · ${formatCoordinates(s.coordinates)}`,
    meta: s.isExchangeHub ? 'EXCHANGE HUB' : 'CLS',
    searchText: `${s.city} ${s.name} ${s.country} ${s.countryCode} ${s.coordinates[1].toFixed(2)} ${s.coordinates[0].toFixed(2)} ${
      s.isExchangeHub ? 'hub exchange' : 'landing station'
    }`.toLowerCase(),
  })),
  ...FAULT_EVENTS.map((f) => ({
    kind: 'fault' as const,
    id: f.id,
    fault: f,
    title: `${f.cableName} — ${f.cause}`,
    subtitle: `${f.dateUtc.slice(0, 10)} · ${f.vesselName ?? 'Dispatch Pending'}`,
    meta: f.status,
    searchText: `${f.cableName} ${f.cause} ${f.status} ${f.vesselName ?? ''} ${f.impactSummary}`.toLowerCase(),
  })),
];

function fuzzyScore(text: string, query: string): number {
  if (!query) return 1;
  const idx = text.indexOf(query);
  if (idx !== -1) {
    return 100 - Math.min(idx, 60);
  }
  // Subsequence fuzzy match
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
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [isOpen]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return ALL_ENTRIES.slice(0, 18);
    }

    const scored: Array<{ entry: SearchEntry; score: number }> = [];
    for (const entry of ALL_ENTRIES) {
      const s = fuzzyScore(entry.searchText, q);
      if (s > 0) {
        scored.push({ entry, score: s });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 24).map((x) => x.entry);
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

  if (!isOpen) return null;

  const commitEntry = (entry: SearchEntry) => {
    if (entry.kind === 'cable') {
      onSelectCable(entry.id);
    } else if (entry.kind === 'station') {
      onSelectStation(entry.id);
    } else {
      onSelectFault(entry.fault);
    }
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (results.length === 0 ? 0 : (prev + 1) % results.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        results.length === 0 ? 0 : (prev - 1 + results.length) % results.length
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = results[activeIndex];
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
          <kbd
            className="mono-data text-[10px] px-1.5 py-0.5 border"
            style={{
              borderColor: 'var(--border-strong)',
              color: 'var(--text-muted)',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            ESC
          </kbd>
        </div>

        {/* Results List */}
        <div ref={listRef} className="flex-1 overflow-y-auto meridian-scroll py-1">
          {results.length === 0 ? (
            <div
              className="px-4 py-8 text-center mono-data text-[12px]"
              style={{ color: 'var(--text-muted)' }}
            >
              NO MATCHING SUBSEA INFRASTRUCTURE FOUND FOR "{query.toUpperCase()}"
            </div>
          ) : (
            results.map((entry, idx) => {
              const selected = idx === activeIndex;
              return (
                <button
                  key={`${entry.kind}-${entry.id}`}
                  type="button"
                  data-cmd-index={idx}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => commitEntry(entry)}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left border-l-2 transition-colors"
                  style={{
                    backgroundColor: selected ? 'var(--bg-surface-3)' : 'transparent',
                    borderLeftColor: selected ? 'var(--accent-signal)' : 'transparent',
                  }}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {entry.kind === 'cable' ? (
                      <Cable size={14} style={{ color: 'var(--accent-signal)' }} className="shrink-0" />
                    ) : entry.kind === 'station' ? (
                      <MapPin size={14} style={{ color: 'var(--text-secondary)' }} className="shrink-0" />
                    ) : (
                      <AlertTriangle size={14} style={{ color: 'var(--status-fault)' }} className="shrink-0" />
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
                          : 'var(--text-secondary)',
                    }}
                  >
                    {entry.meta}
                  </span>
                </button>
              );
            })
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
          <span>↑↓ NAVIGATE · ↵ SELECT & FLY TO TARGET</span>
          <span>{results.length} INDEXED</span>
        </div>
      </div>
    </div>
  );
}
