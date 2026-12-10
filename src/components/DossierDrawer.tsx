import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Check,
  Crosshair,
  GitCompare,
  Link2,
  MapPin,
  X,
} from 'lucide-react';
import { CABLE_BY_ID, getCableAllStationIds } from '../data/cables';
import { FAULT_EVENTS } from '../data/faults';
import { STATION_BY_ID } from '../data/stations';
import type { CableStatus, DossierSelection, FaultEvent } from '../data/types';
import {
  calculateFiberRttMs,
  computeCableLinkBudget,
  computeCableRiskProfile,
} from '../engine/opticalPhysics';
import { formatCoordinates } from '../engine/projection';
import { useBottomSheet, type SheetDetent } from '../hooks/useBottomSheet';
import type { Breakpoint } from '../hooks/useViewport';
import { BathymetryChart } from './BathymetryChart';

interface DossierDrawerProps {
  selection: DossierSelection;
  onClose: () => void;
  onSelect: (next: DossierSelection) => void;
  onFocusCable: (cableId: string) => void;
  onFocusStation: (stationId: string) => void;
  onLocateFault: (fault: FaultEvent) => void;
  onSimulateFromStation: (stationId: string) => void;
  onCompareCable: (cableId: string) => void;
  onScrubDistanceKm: (distanceKm: number | null) => void;
  breakpoint: Breakpoint;
  viewportHeight: number;
}

const STATUS_COLOR: Record<CableStatus, string> = {
  ACTIVE: 'var(--status-active)',
  DEGRADED: 'var(--status-degraded)',
  FAULT: 'var(--status-fault)',
  PLANNED: 'var(--status-planned)',
};

export function DossierDrawer({
  selection,
  onClose,
  onSelect,
  onFocusCable,
  onFocusStation,
  onLocateFault,
  onSimulateFromStation,
  onCompareCable,
  onScrubDistanceKm,
  breakpoint,
  viewportHeight,
}: DossierDrawerProps) {
  const isOpen = selection !== null;
  const isMobile = breakpoint === 'mobile';
  const isTablet = breakpoint === 'tablet';

  const [copiedLink, setCopiedLink] = useState(false);
  const desktopAsideRef = useRef<HTMLElement | null>(null);

  const sheet = useBottomSheet({
    isOpen: isMobile && isOpen,
    viewportHeight: Math.max(viewportHeight - 56, 360),
    initialDetent: 'split',
    onDismiss: onClose,
  });

  // Enforce HTML `inert` attribute when desktop drawer is closed (WCAG 4.1.2 focus discipline)
  useEffect(() => {
    const el = desktopAsideRef.current;
    if (!el) return;
    if (isOpen) {
      el.removeAttribute('inert');
    } else {
      el.setAttribute('inert', '');
    }
  }, [isOpen, breakpoint]);

  useEffect(() => {
    onScrubDistanceKm(null);
    setCopiedLink(false);
  }, [selection, onScrubDistanceKm]);

  const cable = selection?.type === 'cable' ? CABLE_BY_ID.get(selection.id) ?? null : null;
  const station =
    selection?.type === 'station' ? STATION_BY_ID.get(selection.id) ?? null : null;

  const cableFaults = useMemo(() => {
    if (!cable) return [];
    return FAULT_EVENTS.filter((f) => f.cableId === cable.id);
  }, [cable]);

  const allStationIds = useMemo(() => {
    if (!cable) return [];
    return getCableAllStationIds(cable);
  }, [cable]);

  const linkBudget = useMemo(() => {
    if (!cable) return null;
    return computeCableLinkBudget(cable);
  }, [cable]);

  const riskProfile = useMemo(() => {
    if (!cable) return null;
    return computeCableRiskProfile(cable);
  }, [cable]);

  const handleCopyDeepLink = () => {
    if (typeof window === 'undefined') return;
    void navigator.clipboard?.writeText(window.location.href).then(() => {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    });
  };

  const controlBtnSize = isMobile || isTablet ? '44px' : '30px';

  const content = (cable || station) && (
    <div className="dossier-container flex flex-col gap-4 p-4">
      {cable && linkBudget && (
        <>
          {/* Cable Header */}
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2 mb-1.5">
                <span
                  className="inline-flex items-center gap-1.5 px-1.5 py-0.5 border mono-data text-[10px] tracking-wider"
                  style={{
                    borderColor: 'var(--border-strong)',
                    backgroundColor: 'var(--bg-surface-2)',
                    borderRadius: 'var(--radius-xs)',
                    color: STATUS_COLOR[cable.status],
                  }}
                >
                  <span
                    className="inline-block w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: STATUS_COLOR[cable.status] }}
                  />
                  {cable.status}
                </span>
                <span className="mono-data text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  RFS {cable.rfsYear}
                </span>
              </div>
              <h2 className="heading-xl truncate">{cable.name}</h2>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => onCompareCable(cable.id)}
                aria-label={`Compare ${cable.name} with another cable (Shortcut C)`}
                title="Compare with another cable (C)"
                className="flex items-center justify-center border transition-colors hover:border-[var(--accent-signal-border)]"
                style={{
                  width: controlBtnSize,
                  height: controlBtnSize,
                  borderColor: 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-surface-2)',
                  color: 'var(--accent-signal)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                <GitCompare size={14} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={handleCopyDeepLink}
                aria-label="Copy deep link to this cable dossier"
                title={copiedLink ? 'Link copied' : 'Copy direct link'}
                className="flex items-center justify-center border transition-colors"
                style={{
                  width: controlBtnSize,
                  height: controlBtnSize,
                  borderColor: copiedLink ? 'var(--accent-signal-border)' : 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-surface-2)',
                  color: copiedLink ? 'var(--accent-signal)' : 'var(--text-secondary)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                {copiedLink ? <Check size={14} strokeWidth={1.75} /> : <Link2 size={14} strokeWidth={1.75} />}
              </button>
              <button
                type="button"
                onClick={() => onFocusCable(cable.id)}
                aria-label={`Center map on ${cable.name}`}
                className="flex items-center justify-center border transition-colors"
                style={{
                  width: controlBtnSize,
                  height: controlBtnSize,
                  borderColor: 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-surface-2)',
                  color: 'var(--text-secondary)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                <Crosshair size={14} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close technical dossier"
                className="flex items-center justify-center border transition-colors"
                style={{
                  width: controlBtnSize,
                  height: controlBtnSize,
                  borderColor: 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-surface-2)',
                  color: 'var(--text-secondary)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                <X size={15} strokeWidth={1.75} />
              </button>
            </div>
          </div>

          {/* Primary Metrics Grid (Container-Query Adaptive 2-col <-> 3-col) */}
          <div className="metric-grid">
            <div className="p-2.5" style={{ backgroundColor: 'var(--bg-surface-1)' }}>
              <div className="micro-label">CAPACITY</div>
              <div className="mt-1 mono-data text-[16px] font-medium" style={{ color: 'var(--accent-signal)' }}>
                {cable.designCapacityTbps} <span className="text-[11px] text-[var(--text-secondary)]">Tbps</span>
              </div>
              <div className="mono-data text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                {linkBudget.perPairTbps} Tbps/FP
              </div>
            </div>
            <div className="p-2.5" style={{ backgroundColor: 'var(--bg-surface-1)' }}>
              <div className="micro-label">LENGTH</div>
              <div className="mt-1 mono-data text-[16px] font-medium" style={{ color: 'var(--text-primary)' }}>
                {cable.lengthKm.toLocaleString()} <span className="text-[11px] text-[var(--text-secondary)]">km</span>
              </div>
              <div className="mono-data text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                ~{linkBudget.estimatedRepeaters} EDFA
              </div>
            </div>
            <div className="p-2.5" style={{ backgroundColor: 'var(--bg-surface-1)' }}>
              <div className="micro-label">FIBER PAIRS</div>
              <div className="mt-1 mono-data text-[16px] font-medium" style={{ color: 'var(--text-primary)' }}>
                {cable.fiberPairs} <span className="text-[11px] text-[var(--text-secondary)]">FP</span>
              </div>
              <div className="mono-data text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                {cable.branches ? `${cable.branches.length} BU SPUR${cable.branches.length > 1 ? 'S' : ''}` : 'DIRECT'}
              </div>
            </div>
            <div className="p-2.5" style={{ backgroundColor: 'var(--bg-surface-1)' }}>
              <div className="micro-label">MAX DEPTH</div>
              <div className="mt-1 mono-data text-[15px] font-medium" style={{ color: 'var(--text-primary)' }}>
                -{cable.maxDepthMeters.toLocaleString()} <span className="text-[11px] text-[var(--text-secondary)]">m</span>
              </div>
            </div>
            <div className="p-2.5" style={{ backgroundColor: 'var(--bg-surface-1)' }}>
              <div className="micro-label">FIBER RTT FLOOR</div>
              <div className="mt-1 mono-data text-[15px] font-medium" style={{ color: 'var(--text-primary)' }}>
                {calculateFiberRttMs(cable.lengthKm).toFixed(1)}{' '}
                <span className="text-[11px] text-[var(--text-secondary)]">ms</span>
              </div>
            </div>
            <div className="p-2.5" style={{ backgroundColor: 'var(--bg-surface-1)' }}>
              <div className="micro-label">SUPPLIER</div>
              <div className="mt-1 text-[12px] font-medium truncate" style={{ color: 'var(--text-primary)' }} title={cable.supplier}>
                {cable.supplier}
              </div>
            </div>
          </div>

          {(!isMobile || sheet.detent !== 'peek') && (
            <>
              {/* Optical Link Budget & "Data Physically in Flight" Telemetry */}
              <section
                className="border p-2.5 flex flex-col gap-2"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="micro-label">OPTICAL LINK BUDGET</span>
                  <span className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    G.654.E · 0.148 dB/km
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 pt-1 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
                  <div>
                    <div className="micro-label">DATA IN FLIGHT</div>
                    <div className="mono-data text-[13px] font-medium mt-0.5" style={{ color: 'var(--accent-signal)' }}>
                      {linkBudget.dataInFlightTb.toFixed(2)} TB
                    </div>
                  </div>
                  <div>
                    <div className="micro-label">PASSIVE LOSS</div>
                    <div className="mono-data text-[13px] mt-0.5" style={{ color: 'var(--text-primary)' }}>
                      {linkBudget.passiveGlassLossDb.toLocaleString()} dB
                    </div>
                  </div>
                  <div>
                    <div className="micro-label">EST. PFE DC</div>
                    <div className="mono-data text-[13px] mt-0.5" style={{ color: 'var(--text-primary)' }}>
                      ±{linkBudget.estimatedPfeKv} kV
                    </div>
                  </div>
                </div>
              </section>

              {/* Submarine Vulnerability & Depth-Zone Risk Exposure Profile */}
              {riskProfile && (
                <section
                  className="border p-2.5 flex flex-col gap-2"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                    borderRadius: 'var(--radius-xs)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="micro-label">RISK & EXPOSURE PROFILE</span>
                    <span
                      className="mono-data text-[10px] px-1.5 py-0.5 border"
                      style={{
                        borderRadius: 'var(--radius-xs)',
                        borderColor:
                          riskProfile.riskLevel === 'ELEVATED'
                            ? 'rgba(239, 68, 68, 0.45)'
                            : riskProfile.riskLevel === 'MODERATE'
                              ? 'rgba(234, 179, 8, 0.4)'
                              : 'rgba(16, 185, 129, 0.35)',
                        color:
                          riskProfile.riskLevel === 'ELEVATED'
                            ? 'var(--status-fault)'
                            : riskProfile.riskLevel === 'MODERATE'
                              ? 'var(--status-degraded)'
                              : 'var(--status-active)',
                      }}
                    >
                      {riskProfile.riskLevel} · {riskProfile.historicalFaultCount} LOGGED
                    </span>
                  </div>
                  <div
                    className="w-full h-1.5 flex overflow-hidden border"
                    style={{
                      backgroundColor: 'var(--bg-surface-1)',
                      borderColor: 'var(--border-hairline)',
                    }}
                    aria-hidden="true"
                  >
                    <div
                      style={{
                        width: `${riskProfile.shallowShelfPct}%`,
                        backgroundColor: 'var(--status-fault)',
                      }}
                    />
                    <div
                      style={{
                        width: `${riskProfile.slopePct}%`,
                        backgroundColor: 'var(--accent-signal)',
                      }}
                    />
                    <div
                      style={{
                        width: `${riskProfile.abyssalPct}%`,
                        backgroundColor: '#3A3A4A',
                      }}
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2 mono-data text-[10px]">
                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>SHELF &lt;200m</span>
                      <div style={{ color: 'var(--status-fault)' }}>
                        {riskProfile.shallowShelfPct}%
                      </div>
                    </div>
                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>SLOPE</span>
                      <div style={{ color: 'var(--accent-signal)' }}>
                        {riskProfile.slopePct}%
                      </div>
                    </div>
                    <div>
                      <span style={{ color: 'var(--text-muted)' }}>ABYSSAL &gt;3km</span>
                      <div style={{ color: 'var(--text-secondary)' }}>
                        {riskProfile.abyssalPct}%
                      </div>
                    </div>
                  </div>
                </section>
              )}

              {/* Interactive Keyboard + Touch-Scrubbable Bathymetry Profile with Map Sync */}
              <BathymetryChart
                points={cable.bathymetry}
                totalLengthKm={cable.lengthKm}
                maxDepthMeters={cable.maxDepthMeters}
                onScrubDistanceKm={onScrubDistanceKm}
              />

              {/* Engineering Notes */}
              <section>
                <div className="micro-label mb-1.5">TECHNICAL SPECIFICATION</div>
                <p
                  className="text-[13px] leading-relaxed m-0"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {cable.notes}
                </p>
              </section>

              {/* Consortium Owners */}
              <section>
                <div className="micro-label mb-2">
                  CONSORTIUM OWNERS ({cable.owners.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {cable.owners.map((owner) => (
                    <span
                      key={owner}
                      className="text-[12px] px-2 py-1 border"
                      style={{
                        backgroundColor: 'var(--bg-surface-2)',
                        borderColor: 'var(--border-hairline)',
                        color: 'var(--text-primary)',
                        borderRadius: 'var(--radius-xs)',
                      }}
                    >
                      {owner}
                    </span>
                  ))}
                </div>
              </section>

              {/* Landing Stations */}
              <section>
                <div className="micro-label mb-2">
                  LANDING STATIONS ({allStationIds.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {allStationIds.map((stId) => {
                    const st = STATION_BY_ID.get(stId);
                    if (!st) return null;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => {
                          onSelect({ type: 'station', id: st.id });
                          onFocusStation(st.id);
                        }}
                        className="flex items-center gap-1.5 px-2 py-1.5 border text-left transition-colors hover:border-[var(--accent-signal-border)]"
                        style={{
                          minHeight: isMobile || isTablet ? '44px' : '28px',
                          backgroundColor: 'var(--bg-surface-2)',
                          borderColor: 'var(--border-hairline)',
                          borderRadius: 'var(--radius-xs)',
                        }}
                      >
                        <MapPin size={11} style={{ color: 'var(--accent-signal)' }} />
                        <span className="text-[12px]" style={{ color: 'var(--text-primary)' }}>
                          {st.city}
                        </span>
                        <span className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          {st.countryCode}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Historical Fault & Repair Logs */}
              <section>
                <div className="micro-label mb-2">
                  FAULT & REPAIR LOG ({cableFaults.length})
                </div>
                {cableFaults.length === 0 ? (
                  <div
                    className="p-3 border mono-data text-[11px]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-muted)',
                      borderRadius: 'var(--radius-xs)',
                    }}
                  >
                    NO INCIDENTS INDEXED IN OBSERVATORY LEDGER
                  </div>
                ) : (
                  <div
                    className="flex flex-col divide-y border"
                    style={{
                      borderColor: 'var(--border-hairline)',
                      borderRadius: 'var(--radius-xs)',
                    }}
                  >
                    {cableFaults.map((flt) => (
                      <div
                        key={flt.id}
                        className="p-2.5 flex flex-col gap-1.5"
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
                          borderColor: 'var(--border-hairline)',
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="mono-data text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            {flt.dateUtc.slice(0, 10)}
                          </span>
                          <span
                            className="mono-data text-[10px] px-1.5 py-0.5 border"
                            style={{
                              borderColor:
                                flt.status === 'REPAIRED'
                                  ? 'var(--border-hairline)'
                                  : 'rgba(239, 68, 68, 0.45)',
                              color:
                                flt.status === 'REPAIRED'
                                  ? 'var(--status-active)'
                                  : 'var(--status-fault)',
                              borderRadius: 'var(--radius-xs)',
                            }}
                          >
                            {flt.cause}
                          </span>
                        </div>
                        <p className="text-[12px] m-0" style={{ color: 'var(--text-secondary)' }}>
                          {flt.impactSummary}
                        </p>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            {flt.vesselName ?? 'DISPATCH PENDING'} · -{flt.depthMeters}m
                          </span>
                          <button
                            type="button"
                            onClick={() => onLocateFault(flt)}
                            className="mono-data text-[10px] inline-flex items-center gap-1 px-2 py-1 border"
                            style={{
                              minHeight: isMobile || isTablet ? '36px' : '24px',
                              borderColor: 'var(--border-strong)',
                              color: 'var(--text-primary)',
                              borderRadius: 'var(--radius-xs)',
                            }}
                          >
                            LOCATE <ArrowUpRight size={11} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </>
      )}

      {station && (
        <>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 mb-1.5">
                <span
                  className="mono-data text-[10px] px-1.5 py-0.5 border tracking-wider"
                  style={{
                    borderColor: station.isExchangeHub
                      ? 'var(--accent-signal-border)'
                      : 'var(--border-strong)',
                    backgroundColor: station.isExchangeHub
                      ? 'var(--accent-signal-dim)'
                      : 'var(--bg-surface-2)',
                    color: station.isExchangeHub
                      ? 'var(--accent-signal)'
                      : 'var(--text-secondary)',
                    borderRadius: 'var(--radius-xs)',
                  }}
                >
                  {station.isExchangeHub ? 'EXCHANGE HUB' : 'LANDING STATION'}
                </span>
                <span className="mono-data text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {station.countryCode}
                </span>
              </div>
              <h2 className="heading-xl truncate">{station.city}</h2>
              <div className="text-[13px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                {station.name} · {station.country}
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handleCopyDeepLink}
                aria-label="Copy deep link to this station"
                className="flex items-center justify-center border"
                style={{
                  width: controlBtnSize,
                  height: controlBtnSize,
                  borderColor: copiedLink ? 'var(--accent-signal-border)' : 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-surface-2)',
                  color: copiedLink ? 'var(--accent-signal)' : 'var(--text-secondary)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                {copiedLink ? <Check size={14} strokeWidth={1.75} /> : <Link2 size={14} strokeWidth={1.75} />}
              </button>
              <button
                type="button"
                onClick={() => onFocusStation(station.id)}
                aria-label={`Center map on ${station.city}`}
                className="flex items-center justify-center border"
                style={{
                  width: controlBtnSize,
                  height: controlBtnSize,
                  borderColor: 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-surface-2)',
                  color: 'var(--text-secondary)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                <Crosshair size={14} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close station dossier"
                className="flex items-center justify-center border"
                style={{
                  width: controlBtnSize,
                  height: controlBtnSize,
                  borderColor: 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-surface-2)',
                  color: 'var(--text-secondary)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                <X size={15} strokeWidth={1.75} />
              </button>
            </div>
          </div>

          <div className="metric-grid">
            <div className="p-2.5 col-span-2" style={{ backgroundColor: 'var(--bg-surface-1)' }}>
              <div className="micro-label">COORDINATES (WGS84)</div>
              <div className="mt-1 mono-data text-[13px]" style={{ color: 'var(--text-primary)' }}>
                {formatCoordinates(station.coordinates)}
              </div>
            </div>
            <div className="p-2.5" style={{ backgroundColor: 'var(--bg-surface-1)' }}>
              <div className="micro-label">TRUNKS</div>
              <div className="mt-1 mono-data text-[15px]" style={{ color: 'var(--accent-signal)' }}>
                {station.connectedCableIds.length}
              </div>
            </div>
          </div>

          {(!isMobile || sheet.detent !== 'peek') && (
            <>
              <button
                type="button"
                onClick={() => onSimulateFromStation(station.id)}
                className="w-full flex items-center justify-center gap-2 px-3 py-2.5 border mono-data text-[11px] tracking-wider uppercase transition-colors"
                style={{
                  minHeight: isMobile || isTablet ? '44px' : '36px',
                  backgroundColor: 'var(--accent-signal-dim)',
                  borderColor: 'var(--accent-signal-border)',
                  color: 'var(--text-primary)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                <Activity size={13} style={{ color: 'var(--accent-signal)' }} />
                TRACE OPTICAL PATH FROM {station.city.toUpperCase()}
              </button>

              <section>
                <div className="micro-label mb-2">
                  TERMINATING SUBSEA CABLES ({station.connectedCableIds.length})
                </div>
                {station.connectedCableIds.length === 0 ? (
                  <div
                    className="p-3 border text-[12px]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                      color: 'var(--text-secondary)',
                      borderRadius: 'var(--radius-xs)',
                    }}
                  >
                    Inland Tier-1 Exchange Hub linked to coastal landing stations via redundant
                    terrestrial dark-fiber backhaul rings.
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {station.connectedCableIds.map((cbId) => {
                      const cb = CABLE_BY_ID.get(cbId);
                      if (!cb) return null;
                      return (
                        <button
                          key={cb.id}
                          type="button"
                          onClick={() => {
                            onSelect({ type: 'cable', id: cb.id });
                            onFocusCable(cb.id);
                          }}
                          className="w-full p-2.5 border flex items-center justify-between gap-2 text-left transition-colors hover:bg-[var(--bg-surface-3)]"
                          style={{
                            minHeight: isMobile || isTablet ? '48px' : '42px',
                            backgroundColor: 'var(--bg-surface-2)',
                            borderColor: 'var(--border-hairline)',
                            borderRadius: 'var(--radius-xs)',
                          }}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span
                                className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
                                style={{ backgroundColor: STATUS_COLOR[cb.status] }}
                              />
                              <span
                                className="text-[13px] font-medium truncate"
                                style={{ color: 'var(--text-primary)' }}
                              >
                                {cb.name}
                              </span>
                            </div>
                            <div className="mono-data text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                              {cb.lengthKm.toLocaleString()} km · RFS {cb.rfsYear}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="mono-data text-[12px]" style={{ color: 'var(--accent-signal)' }}>
                              {cb.designCapacityTbps} Tbps
                            </div>
                            <div className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                              {cb.fiberPairs} FP
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </>
      )}
    </div>
  );

  // Mobile (< 768px): 3-detent sheet with native scroll-to-drag handoff above bottom dock
  if (isMobile) {
    if (!isOpen || !content) return null;
    const detents: Array<{ key: SheetDetent; label: string }> = [
      { key: 'peek', label: 'PEEK' },
      { key: 'split', label: 'SPLIT' },
      { key: 'expanded', label: 'FULL' },
    ];

    return (
      <aside
        aria-label="Technical Dossier Bottom Sheet"
        className={`sheet-surface fixed left-0 right-0 z-30 border-t flex flex-col ${
          sheet.isDragging ? 'dragging' : ''
        }`}
        style={{
          bottom: 'calc(var(--dock-mobile-total) + env(safe-area-inset-bottom))',
          height: `${sheet.sheetHeightPx}px`,
          transform: `translate3d(0, ${sheet.translateY}px, 0)`,
          backgroundColor: 'var(--bg-surface-1)',
          borderColor: 'var(--border-strong)',
          borderTopLeftRadius: 'var(--radius-sm)',
          borderTopRightRadius: 'var(--radius-sm)',
        }}
      >
        <div
          onPointerDown={sheet.handlePointerDown}
          onPointerMove={sheet.handlePointerMove}
          onPointerUp={sheet.handlePointerUp}
          onPointerCancel={sheet.handlePointerUp}
          className="shrink-0 pt-2.5 pb-2 px-4 flex flex-col items-center gap-2 touch-none border-b cursor-grab active:cursor-grabbing"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div
            className="w-8 h-[3px]"
            style={{
              backgroundColor: 'var(--border-strong)',
              borderRadius: 'var(--radius-xs)',
            }}
            aria-hidden="true"
          />
          <div className="w-full flex items-center justify-between">
            <span className="micro-label">ENGINEERING DOSSIER</span>
            <div
              className="flex items-center gap-1"
              onPointerDown={(e) => e.stopPropagation()}
            >
              {detents.map((d) => (
                <button
                  key={d.key}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    sheet.setDetent(d.key);
                  }}
                  aria-pressed={sheet.detent === d.key}
                  className="mono-data text-[10px] px-2.5 min-h-[28px] border"
                  style={{
                    borderRadius: 'var(--radius-xs)',
                    borderColor:
                      sheet.detent === d.key
                        ? 'var(--accent-signal-border)'
                        : 'var(--border-hairline)',
                    backgroundColor:
                      sheet.detent === d.key ? 'var(--accent-signal-dim)' : 'transparent',
                    color:
                      sheet.detent === d.key ? 'var(--text-primary)' : 'var(--text-muted)',
                  }}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div
          className="flex-1 overflow-y-auto meridian-scroll pb-4"
          onTouchStart={sheet.handleBodyTouchStart}
          onTouchMove={sheet.handleBodyTouchMove}
          onTouchEnd={sheet.handleBodyTouchEnd}
          onTouchCancel={sheet.handleBodyTouchEnd}
        >
          {content}
        </div>
      </aside>
    );
  }

  // Tablet (768px - 1279px)
  if (isTablet) {
    if (!isOpen || !content) return null;
    return (
      <>
        <div
          className="fixed top-[52px] left-0 right-0 bottom-[26px] z-30"
          style={{ backgroundColor: 'rgba(9, 9, 11, 0.45)' }}
          onClick={onClose}
          aria-hidden="true"
        />
        <aside
          aria-label="Technical Dossier Overlay"
          className="drawer-slide fixed top-[52px] right-0 bottom-[26px] z-40 w-[380px] border-l overflow-y-auto meridian-scroll"
          style={{
            backgroundColor: 'var(--bg-surface-1)',
            borderColor: 'var(--border-hairline)',
          }}
        >
          {content}
        </aside>
      </>
    );
  }

  // Desktop (>= 1280px): Zero-reflow overlaid 420px drawer with HTML `inert` when closed
  return (
    <aside
      ref={desktopAsideRef}
      aria-label="Technical Dossier Drawer"
      aria-hidden={!isOpen}
      className="drawer-slide absolute top-0 right-0 bottom-0 z-30 w-[420px] border-l overflow-y-auto meridian-scroll"
      style={{
        backgroundColor: 'var(--bg-surface-1)',
        borderColor: 'var(--border-hairline)',
        transform: isOpen ? 'translate3d(0, 0, 0)' : 'translate3d(100%, 0, 0)',
        opacity: isOpen ? 1 : 0,
        pointerEvents: isOpen ? 'auto' : 'none',
      }}
    >
      {content}
    </aside>
  );
}
