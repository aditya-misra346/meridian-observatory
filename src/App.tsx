import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { SUBSEA_CABLES, CABLE_BY_ID, getCableAllWaypointChains } from './data/cables';
import { STATION_BY_ID } from './data/stations';
import type {
  AppView,
  AtlasFilter,
  DossierSelection,
  FaultEvent,
  FiberProfileId,
  ProjectionPreset,
} from './data/types';
import { computeOpticalPath } from './engine/opticalPhysics';
import { detectPreferredCenterLon } from './engine/projection';
import { useViewport } from './hooks/useViewport';
import { CommandPalette } from './components/CommandPalette';
import { DossierDrawer } from './components/DossierDrawer';
import { FaultLedger } from './components/FaultLedger';
import { LatencySimulator } from './components/LatencySimulator';
import { SideRail } from './components/SideRail';
import { SubseaCanvas, type CameraTargetRequest } from './components/SubseaCanvas';
import { TopTelemetryBar } from './components/TopTelemetryBar';

function readInitialUrlState() {
  if (typeof window === 'undefined') {
    return {
      view: 'atlas' as AppView,
      selection: null as DossierSelection,
      from: 'bom',
      to: 'fra',
      avoidFaults: false,
      planned: false,
      fiber: 'G654E' as FiberProfileId,
      proj: 'atlantic' as ProjectionPreset,
    };
  }

  const params = new URLSearchParams(window.location.search);
  const rawView = params.get('view');
  const view: AppView =
    rawView === 'simulator' || rawView === 'ledger' ? rawView : 'atlas';

  const cableParam = params.get('cable');
  const stationParam = params.get('station');
  let selection: DossierSelection = null;
  if (cableParam && CABLE_BY_ID.has(cableParam)) {
    selection = { type: 'cable', id: cableParam };
  } else if (stationParam && STATION_BY_ID.has(stationParam)) {
    selection = { type: 'station', id: stationParam };
  }

  const fromParam = params.get('from');
  const toParam = params.get('to');
  const from = fromParam && STATION_BY_ID.has(fromParam) ? fromParam : 'bom';
  const to = toParam && STATION_BY_ID.has(toParam) ? toParam : 'fra';

  const rawFiber = params.get('fiber');
  const fiber: FiberProfileId =
    rawFiber === 'G652D' || rawFiber === 'HOLLOW_CORE' ? rawFiber : 'G654E';

  const rawProj = params.get('proj');
  const proj: ProjectionPreset = rawProj === 'pacific' ? 'pacific' : 'atlantic';

  return {
    view,
    selection,
    from,
    to,
    avoidFaults: params.get('avoidFaults') === '1',
    planned: params.get('planned') === '1',
    fiber,
    proj,
  };
}

export function App() {
  const viewport = useViewport();
  const initial = useMemo(readInitialUrlState, []);

  const [activeView, setActiveView] = useState<AppView>(initial.view);
  const [atlasFilter, setAtlasFilter] = useState<AtlasFilter>('ALL');
  const [selection, setSelection] = useState<DossierSelection>(initial.selection);
  const [focusedFault, setFocusedFault] = useState<FaultEvent | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [projectionPreset, setProjectionPreset] = useState<ProjectionPreset>(initial.proj);
  const [scrubDistanceKm, setScrubDistanceKm] = useState<number | null>(null);
  const [mobileMapExpanded, setMobileMapExpanded] = useState(false);
  const [liveStatus, setLiveStatus] = useState('');

  // Optical Path Simulator state
  const [originId, setOriginId] = useState<string>(initial.from);
  const [destinationId, setDestinationId] = useState<string>(initial.to);
  const [avoidFaulted, setAvoidFaulted] = useState<boolean>(initial.avoidFaults);
  const [includePlanned, setIncludePlanned] = useState<boolean>(initial.planned);
  const [fiberProfile, setFiberProfile] = useState<FiberProfileId>(initial.fiber);

  // Camera flight requests
  const cameraReqSeq = useRef(0);
  const [cameraRequest, setCameraRequest] = useState<CameraTargetRequest | null>(null);
  const shortcutsDialogRef = useRef<HTMLDivElement | null>(null);

  const issueCameraRequest = useCallback(
    (req: Omit<CameraTargetRequest, 'id'>) => {
      cameraReqSeq.current += 1;
      setCameraRequest({ ...req, id: cameraReqSeq.current });
    },
    []
  );

  // Synchronize observatory state cleanly to URL query parameters without polluting browser history
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams();
    if (activeView !== 'atlas') params.set('view', activeView);
    if (selection?.type === 'cable') params.set('cable', selection.id);
    if (selection?.type === 'station') params.set('station', selection.id);
    if (activeView === 'simulator') {
      params.set('from', originId);
      params.set('to', destinationId);
      if (avoidFaulted) params.set('avoidFaults', '1');
      if (includePlanned) params.set('planned', '1');
      if (fiberProfile !== 'G654E') params.set('fiber', fiberProfile);
    }
    if (projectionPreset === 'pacific') params.set('proj', 'pacific');

    const query = params.toString();
    const nextUrl = `${window.location.pathname}${query ? `?${query}` : ''}`;
    window.history.replaceState(null, '', nextUrl);
  }, [
    activeView,
    selection,
    originId,
    destinationId,
    avoidFaulted,
    includePlanned,
    fiberProfile,
    projectionPreset,
  ]);

  // Compute active simulated optical path + failover baseline comparison
  const simulatedPath = useMemo(() => {
    if (activeView !== 'simulator') return null;
    return computeOpticalPath(originId, destinationId, {
      avoidFaulted,
      includePlanned,
      fiberProfile,
    });
  }, [activeView, originId, destinationId, avoidFaulted, includePlanned, fiberProfile]);

  const failoverBaselinePath = useMemo(() => {
    if (activeView !== 'simulator' || !avoidFaulted || !simulatedPath) return null;
    const baseline = computeOpticalPath(originId, destinationId, {
      avoidFaulted: false,
      includePlanned,
      fiberProfile,
    });
    if (!baseline || baseline.totalDistanceKm === simulatedPath.totalDistanceKm) {
      return null;
    }
    return baseline;
  }, [activeView, avoidFaulted, simulatedPath, originId, destinationId, includePlanned, fiberProfile]);

  const handleFocusCable = useCallback(
    (cableId: string) => {
      const cable = CABLE_BY_ID.get(cableId);
      if (!cable) return;
      const allPts = getCableAllWaypointChains(cable).flat();
      const preferred = detectPreferredCenterLon(allPts) === 180 ? 'pacific' : 'atlantic';
      setProjectionPreset(preferred);
      issueCameraRequest({ kind: 'bounds', waypoints: allPts });
    },
    [issueCameraRequest]
  );

  const handleFocusStation = useCallback(
    (stationId: string) => {
      const st = STATION_BY_ID.get(stationId);
      if (!st) return;
      const preferred = detectPreferredCenterLon([st.coordinates]) === 180 ? 'pacific' : 'atlantic';
      setProjectionPreset(preferred);
      issueCameraRequest({ kind: 'point', lonLat: st.coordinates, zoom: 3.4 });
    },
    [issueCameraRequest]
  );

  const handleInspectCable = useCallback(
    (cableId: string) => {
      const cable = CABLE_BY_ID.get(cableId);
      if (activeView === 'ledger') {
        setActiveView('atlas');
      }
      setFocusedFault(null);
      setSelection({ type: 'cable', id: cableId });
      handleFocusCable(cableId);
      if (cable) setLiveStatus(`Inspecting ${cable.name} technical dossier.`);
    },
    [activeView, handleFocusCable]
  );

  const handleInspectStation = useCallback(
    (stationId: string) => {
      const st = STATION_BY_ID.get(stationId);
      if (activeView === 'ledger') {
        setActiveView('atlas');
      }
      setFocusedFault(null);
      setSelection({ type: 'station', id: stationId });
      handleFocusStation(stationId);
      if (st) setLiveStatus(`Inspecting ${st.city} landing station.`);
    },
    [activeView, handleFocusStation]
  );

  const handleLocateFault = useCallback(
    (fault: FaultEvent) => {
      setActiveView('atlas');
      setAtlasFilter('ALL');
      setFocusedFault(fault);
      setSelection({ type: 'cable', id: fault.cableId });
      const preferred = detectPreferredCenterLon([fault.coordinates]) === 180 ? 'pacific' : 'atlantic';
      setProjectionPreset(preferred);
      issueCameraRequest({ kind: 'point', lonLat: fault.coordinates, zoom: 4.4 });
      setLiveStatus(`Located ${fault.cause} fault on ${fault.cableName}.`);
    },
    [issueCameraRequest]
  );

  const handleSimulateFromStation = useCallback(
    (stationId: string) => {
      setOriginId(stationId);
      if (destinationId === stationId) {
        setDestinationId(stationId === 'fra' ? 'nyc' : 'fra');
      }
      setSelection(null);
      setFocusedFault(null);
      setActiveView('simulator');
      setLiveStatus('Opened optical path simulator.');
    },
    [destinationId]
  );

  const handleQuickRoute = useCallback((orig: string, dest: string) => {
    setOriginId(orig);
    setDestinationId(dest);
    setSelection(null);
    setFocusedFault(null);
    setActiveView('simulator');
    setLiveStatus(`Tracing optical path from ${orig.toUpperCase()} to ${dest.toUpperCase()}.`);
  }, []);

  const handleSwapHubs = useCallback(() => {
    setOriginId(destinationId);
    setDestinationId(originId);
  }, [originId, destinationId]);

  // Reframe map & auto-orient Atlantic/Pacific center when simulated route updates
  useEffect(() => {
    if (activeView !== 'simulator' || !simulatedPath) return;
    const allPoints = simulatedPath.routeWaypoints.flat();
    if (allPoints.length > 0) {
      const preferred = detectPreferredCenterLon(allPoints) === 180 ? 'pacific' : 'atlantic';
      setProjectionPreset(preferred);
      issueCameraRequest({ kind: 'bounds', waypoints: allPoints });
      setLiveStatus(
        `Simulated optical route: ${simulatedPath.totalDistanceKm.toLocaleString()} km, ${simulatedPath.operationalRttMs.toFixed(1)} ms estimated RTT.`
      );
    }
  }, [activeView, simulatedPath, issueCameraRequest]);

  // Focus trap for Shortcuts Modal
  useEffect(() => {
    if (!shortcutsOpen) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    const btn = shortcutsDialogRef.current?.querySelector<HTMLElement>('button');
    btn?.focus();

    const handleTrap = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const root = shortcutsDialogRef.current;
      if (!root) return;
      const focusables = Array.from(root.querySelectorAll<HTMLElement>('button'));
      if (focusables.length === 0) return;
      e.preventDefault();
      focusables[0]?.focus();
    };
    window.addEventListener('keydown', handleTrap);
    return () => {
      window.removeEventListener('keydown', handleTrap);
      prevFocus?.focus();
    };
  }, [shortcutsOpen]);

  // Full Global Keyboard Matrix
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShortcutsOpen(false);
        setCommandOpen((prev) => !prev);
        return;
      }

      if (e.key === 'Escape') {
        if (commandOpen) {
          setCommandOpen(false);
          return;
        }
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        if (selection) {
          setSelection(null);
          return;
        }
        if (focusedFault) {
          setFocusedFault(null);
          return;
        }
      }

      if (isEditable || commandOpen) return;

      if (e.key === '1') {
        setActiveView('atlas');
        setLiveStatus('Switched to Subsea Vector Atlas.');
      } else if (e.key === '2') {
        setActiveView('simulator');
        setLiveStatus('Switched to Optical Path Simulator.');
      } else if (e.key === '3') {
        setActiveView('ledger');
        setSelection(null);
        setLiveStatus('Switched to Fault and Outage Ledger.');
      } else if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
      } else if (e.key.toLowerCase() === 'p') {
        setProjectionPreset((prev) => (prev === 'atlantic' ? 'pacific' : 'atlantic'));
      } else if (e.key === '+' || e.key === '=') {
        issueCameraRequest({ kind: 'zoomDelta', zoomFactor: 1.4 });
      } else if (e.key === '-' || e.key === '_') {
        issueCameraRequest({ kind: 'zoomDelta', zoomFactor: 1 / 1.4 });
      } else if (e.key === '0') {
        issueCameraRequest({ kind: 'reset' });
      } else if (
        (e.key === 'ArrowRight' || e.key === 'ArrowLeft') &&
        selection?.type === 'cable'
      ) {
        const idx = SUBSEA_CABLES.findIndex((c) => c.id === selection.id);
        if (idx !== -1) {
          const delta = e.key === 'ArrowRight' ? 1 : -1;
          const next =
            SUBSEA_CABLES[(idx + delta + SUBSEA_CABLES.length) % SUBSEA_CABLES.length];
          if (next) {
            e.preventDefault();
            setSelection({ type: 'cable', id: next.id });
            handleFocusCable(next.id);
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [commandOpen, shortcutsOpen, selection, focusedFault, handleFocusCable, issueCameraRequest]);

  const showCanvas = activeView === 'atlas' || activeView === 'simulator';
  const desktopDrawerInsetPx = viewport.isDesktop && selection !== null ? 420 : 0;
  // On narrow portrait tablets (< 900px), hide Simulator panel when Dossier overlay is open so panels never collide
  const hideTabletSimForDossier =
    viewport.isTablet && viewport.width < 900 && selection !== null;

  return (
    <div
      className="h-[100dvh] w-screen overflow-hidden flex flex-col"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
    >
      {/* Screen-Reader Live Telemetry Announcer */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </div>

      {/* Top Telemetry Bar */}
      <TopTelemetryBar
        activeView={activeView}
        onViewChange={(view) => {
          setActiveView(view);
          if (view === 'ledger') {
            setSelection(null);
          }
        }}
        onOpenCommand={() => setCommandOpen(true)}
        breakpoint={viewport.breakpoint}
      />

      {/* Primary Workspace Shell */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        {/* Desktop Persistent Left Rail */}
        {viewport.isDesktop && (
          <SideRail
            activeView={activeView}
            onViewChange={(view) => {
              setActiveView(view);
              if (view === 'ledger') setSelection(null);
            }}
            onOpenShortcuts={() => setShortcutsOpen(true)}
            breakpoint={viewport.breakpoint}
          />
        )}

        {/* Main Viewport */}
        <main
          className={`flex-1 min-w-0 min-h-0 flex relative overflow-hidden ${
            viewport.isMobile && activeView === 'simulator' ? 'flex-col' : 'flex-row'
          }`}
        >
          {/* Simulator Panel (Side panel on Desktop/Tablet) */}
          {activeView === 'simulator' && !viewport.isMobile && !hideTabletSimForDossier && (
            <LatencySimulator
              originId={originId}
              destinationId={destinationId}
              avoidFaulted={avoidFaulted}
              includePlanned={includePlanned}
              fiberProfile={fiberProfile}
              onChangeOrigin={setOriginId}
              onChangeDestination={setDestinationId}
              onSwap={handleSwapHubs}
              onToggleAvoidFaulted={() => setAvoidFaulted((prev) => !prev)}
              onToggleIncludePlanned={() => setIncludePlanned((prev) => !prev)}
              onChangeFiberProfile={setFiberProfile}
              result={simulatedPath}
              failoverBaseline={failoverBaselinePath}
              onInspectCable={handleInspectCable}
              onInspectStation={handleInspectStation}
              onClose={() => setActiveView('atlas')}
              breakpoint={viewport.breakpoint}
            />
          )}

          {/* Subsea Vector Canvas (Zero-reflow when Desktop drawer slides in) */}
          {showCanvas && (
            <div
              className={
                viewport.isMobile && activeView === 'simulator'
                  ? `w-full shrink-0 border-b transition-[height] duration-150 ${
                      mobileMapExpanded ? 'h-[58%]' : 'h-[34%]'
                    }`
                  : 'flex-1 min-w-0 h-full'
              }
              style={{ borderColor: 'var(--border-hairline)' }}
            >
              <SubseaCanvas
                selection={selection}
                onSelect={(next) => {
                  setSelection(next);
                  setFocusedFault(null);
                }}
                atlasFilter={atlasFilter}
                onFilterChange={setAtlasFilter}
                simulatedPath={simulatedPath}
                failoverBaselinePath={failoverBaselinePath}
                focusedFault={focusedFault}
                onSelectFaultPin={handleLocateFault}
                onClearFaultFocus={() => setFocusedFault(null)}
                cameraRequest={cameraRequest}
                projectionPreset={projectionPreset}
                onProjectionPresetChange={setProjectionPreset}
                scrubDistanceKm={scrubDistanceKm}
                rightInsetPx={desktopDrawerInsetPx}
                isMobile={viewport.isMobile}
                isTablet={viewport.isTablet}
                prefersReducedMotion={viewport.prefersReducedMotion}
              />
            </div>
          )}

          {/* Mobile Simulator Lower Panel */}
          {activeView === 'simulator' && viewport.isMobile && (
            <div className="flex-1 min-h-0 w-full overflow-hidden">
              <LatencySimulator
                originId={originId}
                destinationId={destinationId}
                avoidFaulted={avoidFaulted}
                includePlanned={includePlanned}
                fiberProfile={fiberProfile}
                onChangeOrigin={setOriginId}
                onChangeDestination={setDestinationId}
                onSwap={handleSwapHubs}
                onToggleAvoidFaulted={() => setAvoidFaulted((prev) => !prev)}
                onToggleIncludePlanned={() => setIncludePlanned((prev) => !prev)}
                onChangeFiberProfile={setFiberProfile}
                result={simulatedPath}
                failoverBaseline={failoverBaselinePath}
                onInspectCable={handleInspectCable}
                onInspectStation={handleInspectStation}
                mobileMapExpanded={mobileMapExpanded}
                onToggleMobileMapExpanded={() => setMobileMapExpanded((prev) => !prev)}
                breakpoint={viewport.breakpoint}
              />
            </div>
          )}

          {/* Fault & Outage Ledger Full-Height View */}
          {activeView === 'ledger' && (
            <FaultLedger
              onLocateFault={handleLocateFault}
              onInspectCable={handleInspectCable}
              breakpoint={viewport.breakpoint}
            />
          )}

          {/* Technical Dossier Drawer / Overlay / 3-Detent Mobile Bottom Sheet */}
          <DossierDrawer
            selection={selection}
            onClose={() => setSelection(null)}
            onSelect={setSelection}
            onFocusCable={handleFocusCable}
            onFocusStation={handleFocusStation}
            onLocateFault={handleLocateFault}
            onSimulateFromStation={handleSimulateFromStation}
            onScrubDistanceKm={setScrubDistanceKm}
            breakpoint={viewport.breakpoint}
            viewportHeight={viewport.height}
          />
        </main>
      </div>

      {/* Mobile Thumb-Zone Bottom Dock */}
      {viewport.isMobile && (
        <SideRail
          activeView={activeView}
          onViewChange={(view) => {
            setActiveView(view);
            if (view === 'ledger' || view === 'simulator') {
              setSelection(null);
            }
          }}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          breakpoint={viewport.breakpoint}
        />
      )}

      {/* Global Command Palette (⌘K / Ctrl+K) */}
      <CommandPalette
        isOpen={commandOpen}
        onClose={() => setCommandOpen(false)}
        onSelectCable={handleInspectCable}
        onSelectStation={handleInspectStation}
        onSelectFault={handleLocateFault}
        onSelectQuickRoute={handleQuickRoute}
      />

      {/* Keyboard Shortcuts Reference Modal (?) */}
      {shortcutsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(9, 9, 11, 0.72)' }}
          onClick={() => setShortcutsOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Keyboard shortcuts reference"
        >
          <div
            ref={shortcutsDialogRef}
            className="w-full max-w-[420px] border"
            style={{
              backgroundColor: 'var(--bg-surface-2)',
              borderColor: 'var(--border-strong)',
              borderRadius: 'var(--radius-sm)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="px-4 py-3 border-b flex items-center justify-between"
              style={{
                backgroundColor: 'var(--bg-surface-1)',
                borderColor: 'var(--border-hairline)',
              }}
            >
              <div>
                <div className="micro-label">KEYBOARD INTERFACE</div>
                <h2 className="heading-lg mt-0.5">Command Shortcuts</h2>
              </div>
              <button
                type="button"
                onClick={() => setShortcutsOpen(false)}
                aria-label="Close shortcuts dialog"
                className="w-8 h-8 flex items-center justify-center border"
                style={{
                  borderColor: 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-surface-2)',
                  color: 'var(--text-secondary)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                <X size={14} />
              </button>
            </div>
            <div
              className="p-4 flex flex-col gap-2.5 text-[13px]"
              style={{ color: 'var(--text-secondary)' }}
            >
              {(
                [
                  ['⌘K / Ctrl+K', 'Open global search command palette'],
                  ['1 / 2 / 3', 'Switch Atlas / Simulator / Fault Ledger'],
                  ['← / →', 'Cycle next / previous cable in Dossier'],
                  ['+ / − / 0', 'Zoom in, zoom out, or Fit All'],
                  ['P', 'Toggle 0° Atlantic / 180° Pacific center'],
                  ['Esc', 'Dismiss modal, dossier, or fault reticle'],
                  ['?', 'Toggle keyboard shortcuts dialog'],
                ] as const
              ).map(([keys, desc]) => (
                <div key={keys} className="flex items-center justify-between gap-3">
                  <span>{desc}</span>
                  <kbd
                    className="mono-data text-[11px] px-1.5 py-0.5 border shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-surface-1)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-primary)',
                      borderRadius: 'var(--radius-xs)',
                    }}
                  >
                    {keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
