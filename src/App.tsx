import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { SUBSEA_CABLES, CABLE_BY_ID, getCableAllWaypointChains } from './data/cables';
import { CHOKEPOINT_BY_ID } from './data/chokepoints';
import { FAULT_EVENTS } from './data/faults';
import { STATION_BY_ID } from './data/stations';
import type {
  AppView,
  AtlasFilter,
  ChokepointId,
  DossierSelection,
  FaultEvent,
  FiberProfileId,
} from './data/types';
import { computeOpticalPath } from './engine/opticalPhysics';
import { computeOptimalCenterLon } from './engine/projection';
import { useViewport } from './hooks/useViewport';
import { CableCompareModal } from './components/CableCompareModal';
import { CommandPalette } from './components/CommandPalette';
import { DossierDrawer } from './components/DossierDrawer';
import { FaultLedger } from './components/FaultLedger';
import { LatencySimulator } from './components/LatencySimulator';
import { SideRail } from './components/SideRail';
import { SubseaCanvas, type CameraTargetRequest } from './components/SubseaCanvas';
import { TopTelemetryBar } from './components/TopTelemetryBar';

const ACTIVE_FAULT_COUNT = FAULT_EVENTS.filter((f) => f.status !== 'REPAIRED').length;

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
      chokepoint: null as ChokepointId | null,
      centerLon: 0,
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

  const rawCp = params.get('chokepoint') as ChokepointId | null;
  const chokepoint = rawCp && CHOKEPOINT_BY_ID.has(rawCp) ? rawCp : null;

  const rawProj = params.get('proj');
  let centerLon = 0;
  if (rawProj === 'pacific') {
    centerLon = 180;
  } else if (rawProj !== null && rawProj !== 'atlantic') {
    const parsed = Number(rawProj);
    if (Number.isFinite(parsed) && parsed >= -180 && parsed <= 180) {
      centerLon = Math.round(parsed);
    }
  }

  return {
    view,
    selection,
    from,
    to,
    avoidFaults: params.get('avoidFaults') === '1',
    planned: params.get('planned') === '1',
    fiber,
    chokepoint,
    centerLon,
  };
}

export function App() {
  const viewport = useViewport();
  const initial = useMemo(readInitialUrlState, []);

  const [activeView, setActiveView] = useState<AppView>(initial.view);
  const [atlasFilter, setAtlasFilter] = useState<AtlasFilter>('ALL');
  const [selection, setSelection] = useState<DossierSelection>(initial.selection);
  const [compareCableBId, setCompareCableBId] = useState<string | null>(null);
  const [focusedFault, setFocusedFault] = useState<FaultEvent | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [layersToggleSeq, setLayersToggleSeq] = useState(0);
  const [centerLon, setCenterLon] = useState<number>(initial.centerLon);
  const [scrubDistanceKm, setScrubDistanceKm] = useState<number | null>(null);
  const [mobileMapExpanded, setMobileMapExpanded] = useState(false);
  const [liveStatus, setLiveStatus] = useState('');

  // Optical Path Simulator & Chokepoint state
  const [originId, setOriginId] = useState<string>(initial.from);
  const [destinationId, setDestinationId] = useState<string>(initial.to);
  const [avoidFaulted, setAvoidFaulted] = useState<boolean>(initial.avoidFaults);
  const [includePlanned, setIncludePlanned] = useState<boolean>(initial.planned);
  const [fiberProfile, setFiberProfile] = useState<FiberProfileId>(initial.fiber);
  const [activeChokepointId, setActiveChokepointId] = useState<ChokepointId | null>(
    initial.chokepoint
  );

  // PING TRACE Photon Race state
  const [pingRunning, setPingRunning] = useState(false);
  const [pingElapsedMs, setPingElapsedMs] = useState<number | null>(null);

  // Camera flight requests
  const cameraReqSeq = useRef(0);
  const [cameraRequest, setCameraRequest] = useState<CameraTargetRequest | null>(null);
  const shortcutsDialogRef = useRef<HTMLDivElement | null>(null);
  const initialDeepLinkFramedRef = useRef(false);

  const issueCameraRequest = useCallback(
    (req: Omit<CameraTargetRequest, 'id'>) => {
      cameraReqSeq.current += 1;
      setCameraRequest({ ...req, id: cameraReqSeq.current });
    },
    []
  );

  // Compute simulated optical path + failover baseline comparison
  const simulatedPath = useMemo(() => {
    if (activeView !== 'simulator') return null;
    return computeOpticalPath(originId, destinationId, {
      avoidFaulted,
      includePlanned,
      fiberProfile,
      chokepointId: activeChokepointId,
    });
  }, [activeView, originId, destinationId, avoidFaulted, includePlanned, fiberProfile, activeChokepointId]);

  const failoverBaselinePath = useMemo(() => {
    if (activeView !== 'simulator' || (!avoidFaulted && !activeChokepointId) || !simulatedPath) {
      return null;
    }
    const baseline = computeOpticalPath(originId, destinationId, {
      avoidFaulted: false,
      includePlanned,
      fiberProfile,
      chokepointId: null,
    });
    if (!baseline || baseline.totalDistanceKm === simulatedPath.totalDistanceKm) {
      return null;
    }
    return baseline;
  }, [
    activeView,
    avoidFaulted,
    activeChokepointId,
    simulatedPath,
    originId,
    destinationId,
    includePlanned,
    fiberProfile,
  ]);

  // Run PING TRACE scaled photon animation loop (100x slow-motion, ~3.2s round trip)
  useEffect(() => {
    if (!pingRunning || !simulatedPath || viewport.prefersReducedMotion) {
      setPingElapsedMs(null);
      return;
    }

    const totalRttMs = simulatedPath.operationalRttMs;
    const animDurationMs = Math.max(2200, Math.min(4800, totalRttMs * 22));
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const frac = Math.min(1, (now - startTime) / animDurationMs);
      setPingElapsedMs(frac * totalRttMs);
      if (frac < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        setPingRunning(false);
        setPingElapsedMs(null);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [pingRunning, simulatedPath, viewport.prefersReducedMotion]);

  // Stop ping trace cleanly whenever route or view changes
  useEffect(() => {
    setPingRunning(false);
    setPingElapsedMs(null);
  }, [activeView, originId, destinationId, avoidFaulted, includePlanned, fiberProfile, activeChokepointId]);

  // Dynamic Document <title>
  useEffect(() => {
    if (selection?.type === 'cable') {
      const cb = CABLE_BY_ID.get(selection.id);
      if (cb) {
        document.title = `${cb.name} (${cb.designCapacityTbps} Tbps) — MERIDIAN`;
        return;
      }
    }
    if (selection?.type === 'station') {
      const st = STATION_BY_ID.get(selection.id);
      if (st) {
        document.title = `${st.city} (${st.countryCode}) — MERIDIAN`;
        return;
      }
    }
    if (activeView === 'simulator' && simulatedPath) {
      const orig = STATION_BY_ID.get(simulatedPath.originId);
      const dest = STATION_BY_ID.get(simulatedPath.destinationId);
      document.title = `${orig?.city ?? originId} ↔ ${dest?.city ?? destinationId} (${simulatedPath.operationalRttMs.toFixed(1)} ms) — MERIDIAN`;
      return;
    }
    if (activeView === 'ledger') {
      document.title = `Fault Ledger (${ACTIVE_FAULT_COUNT} Active) — MERIDIAN`;
      return;
    }
    document.title = 'MERIDIAN — Global Subsea Fiber & Physical Internet Observatory';
  }, [activeView, selection, simulatedPath, originId, destinationId]);

  // URL Deep-Link Synchronization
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
      if (activeChokepointId) params.set('chokepoint', activeChokepointId);
    }
    if (centerLon === 180) params.set('proj', 'pacific');
    else if (centerLon !== 0) params.set('proj', String(centerLon));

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
    activeChokepointId,
    centerLon,
  ]);

  const handleFocusCable = useCallback(
    (cableId: string) => {
      const cable = CABLE_BY_ID.get(cableId);
      if (!cable) return;
      const allPts = getCableAllWaypointChains(cable).flat();
      setCenterLon(computeOptimalCenterLon(allPts));
      issueCameraRequest({ kind: 'bounds', waypoints: allPts });
    },
    [issueCameraRequest]
  );

  const handleFocusStation = useCallback(
    (stationId: string) => {
      const st = STATION_BY_ID.get(stationId);
      if (!st) return;
      setCenterLon(computeOptimalCenterLon([st.coordinates]));
      issueCameraRequest({ kind: 'point', lonLat: st.coordinates, zoom: 3.4 });
    },
    [issueCameraRequest]
  );

  // Fix Bug #2: Frame deep-linked cable or station automatically on initial mount
  useEffect(() => {
    if (initialDeepLinkFramedRef.current) return;
    initialDeepLinkFramedRef.current = true;

    if (initial.selection?.type === 'cable') {
      const cbId = initial.selection.id;
      requestAnimationFrame(() => handleFocusCable(cbId));
    } else if (initial.selection?.type === 'station') {
      const stId = initial.selection.id;
      requestAnimationFrame(() => handleFocusStation(stId));
    }
  }, [initial.selection, handleFocusCable, handleFocusStation]);

  const handleInspectCable = useCallback(
    (cableId: string) => {
      const cable = CABLE_BY_ID.get(cableId);
      if (activeView === 'ledger') {
        setActiveView('atlas');
      }
      setFocusedFault(null);
      setCompareCableBId(null);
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
      setCompareCableBId(null);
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
      setCompareCableBId(null);
      setFocusedFault(fault);
      setSelection({ type: 'cable', id: fault.cableId });
      setCenterLon(computeOptimalCenterLon([fault.coordinates]));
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
      setCompareCableBId(null);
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
    setCompareCableBId(null);
    setFocusedFault(null);
    setActiveView('simulator');
    setLiveStatus(`Tracing optical path from ${orig.toUpperCase()} to ${dest.toUpperCase()}.`);
  }, []);

  const handleOpenCompare = useCallback((cableAId: string) => {
    const defaultOther =
      SUBSEA_CABLES.find((c) => c.id !== cableAId && c.id === 'amitie') ??
      SUBSEA_CABLES.find((c) => c.id !== cableAId);
    if (defaultOther) {
      setCompareCableBId(defaultOther.id);
    }
  }, []);

  const handleSwapHubs = useCallback(() => {
    setOriginId(destinationId);
    setDestinationId(originId);
  }, [originId, destinationId]);

  // Reframe map & auto-orient continuous circular-mean longitude when simulated route updates
  useEffect(() => {
    if (activeView !== 'simulator' || !simulatedPath) return;
    const allPoints = simulatedPath.routeWaypoints.flat();
    if (allPoints.length > 0) {
      setCenterLon(computeOptimalCenterLon(allPoints));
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
        setCompareCableBId(null);
        setCommandOpen((prev) => !prev);
        return;
      }

      if (e.key === 'Escape') {
        if (commandOpen) {
          setCommandOpen(false);
          return;
        }
        if (compareCableBId) {
          setCompareCableBId(null);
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

      if (isEditable || commandOpen || compareCableBId) return;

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
        setCenterLon((prev) => (Math.abs(prev) >= 90 ? 0 : 180));
      } else if (e.key.toLowerCase() === 'l') {
        setLayersToggleSeq((prev) => prev + 1);
      } else if (e.key.toLowerCase() === 'c' && selection?.type === 'cable') {
        handleOpenCompare(selection.id);
      } else if (e.key === '+' || e.key === '=') {
        issueCameraRequest({ kind: 'zoomDelta', zoomFactor: 1.4 });
      } else if (e.key === '-' || e.key === '_') {
        issueCameraRequest({ kind: 'zoomDelta', zoomFactor: 1 / 1.4 });
      } else if (e.key === '0') {
        issueCameraRequest({ kind: 'reset' });
      } else if (
        (e.key === 'ArrowRight' || e.key === 'ArrowLeft') &&
        selection?.type === 'cable' &&
        target?.getAttribute('role') !== 'slider'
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
  }, [
    commandOpen,
    compareCableBId,
    shortcutsOpen,
    selection,
    focusedFault,
    handleFocusCable,
    handleOpenCompare,
    issueCameraRequest,
  ]);

  const showCanvas = activeView === 'atlas' || activeView === 'simulator';
  const desktopDrawerInsetPx = viewport.isDesktop && selection !== null ? 420 : 0;
  const hideTabletSimForDossier =
    viewport.isTablet && viewport.width < 900 && selection !== null;

  return (
    <div
      className="h-[100dvh] w-screen overflow-hidden flex flex-col"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
    >
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </div>

      <TopTelemetryBar
        activeView={activeView}
        onViewChange={(view) => {
          setActiveView(view);
          if (view === 'ledger') setSelection(null);
        }}
        onOpenCommand={() => setCommandOpen(true)}
        breakpoint={viewport.breakpoint}
      />

      <div className="flex-1 min-h-0 flex overflow-hidden relative">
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

        <main
          className={`flex-1 min-w-0 min-h-0 flex relative overflow-hidden ${
            viewport.isMobile && activeView === 'simulator' ? 'flex-col' : 'flex-row'
          }`}
        >
          {activeView === 'simulator' && !viewport.isMobile && !hideTabletSimForDossier && (
            <LatencySimulator
              originId={originId}
              destinationId={destinationId}
              avoidFaulted={avoidFaulted}
              includePlanned={includePlanned}
              fiberProfile={fiberProfile}
              activeChokepointId={activeChokepointId}
              pingElapsedMs={pingElapsedMs}
              onChangeOrigin={setOriginId}
              onChangeDestination={setDestinationId}
              onSwap={handleSwapHubs}
              onToggleAvoidFaulted={() => setAvoidFaulted((prev) => !prev)}
              onToggleIncludePlanned={() => setIncludePlanned((prev) => !prev)}
              onChangeFiberProfile={setFiberProfile}
              onChangeChokepoint={setActiveChokepointId}
              onTogglePingTrace={() => setPingRunning((prev) => !prev)}
              result={simulatedPath}
              failoverBaseline={failoverBaselinePath}
              onInspectCable={handleInspectCable}
              onInspectStation={handleInspectStation}
              onClose={() => setActiveView('atlas')}
              prefersReducedMotion={viewport.prefersReducedMotion}
              breakpoint={viewport.breakpoint}
            />
          )}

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
                compareCableId={compareCableBId}
                onSelect={(next) => {
                  setSelection(next);
                  setCompareCableBId(null);
                  setFocusedFault(null);
                }}
                atlasFilter={atlasFilter}
                onFilterChange={setAtlasFilter}
                simulatedPath={simulatedPath}
                failoverBaselinePath={failoverBaselinePath}
                activeChokepointId={activeView === 'simulator' ? activeChokepointId : null}
                pingElapsedMs={pingElapsedMs}
                focusedFault={focusedFault}
                onSelectFaultPin={handleLocateFault}
                onClearFaultFocus={() => setFocusedFault(null)}
                cameraRequest={cameraRequest}
                centerLon={centerLon}
                onCenterLonChange={setCenterLon}
                layersToggleSeq={layersToggleSeq}
                scrubDistanceKm={scrubDistanceKm}
                rightInsetPx={desktopDrawerInsetPx}
                isMobile={viewport.isMobile}
                isTablet={viewport.isTablet}
                prefersReducedMotion={viewport.prefersReducedMotion}
              />
            </div>
          )}

          {activeView === 'simulator' && viewport.isMobile && (
            <div className="flex-1 min-h-0 w-full overflow-hidden">
              <LatencySimulator
                originId={originId}
                destinationId={destinationId}
                avoidFaulted={avoidFaulted}
                includePlanned={includePlanned}
                fiberProfile={fiberProfile}
                activeChokepointId={activeChokepointId}
                pingElapsedMs={pingElapsedMs}
                onChangeOrigin={setOriginId}
                onChangeDestination={setDestinationId}
                onSwap={handleSwapHubs}
                onToggleAvoidFaulted={() => setAvoidFaulted((prev) => !prev)}
                onToggleIncludePlanned={() => setIncludePlanned((prev) => !prev)}
                onChangeFiberProfile={setFiberProfile}
                onChangeChokepoint={setActiveChokepointId}
                onTogglePingTrace={() => setPingRunning((prev) => !prev)}
                result={simulatedPath}
                failoverBaseline={failoverBaselinePath}
                onInspectCable={handleInspectCable}
                onInspectStation={handleInspectStation}
                mobileMapExpanded={mobileMapExpanded}
                onToggleMobileMapExpanded={() => setMobileMapExpanded((prev) => !prev)}
                prefersReducedMotion={viewport.prefersReducedMotion}
                breakpoint={viewport.breakpoint}
              />
            </div>
          )}

          {activeView === 'ledger' && (
            <FaultLedger
              onLocateFault={handleLocateFault}
              onInspectCable={handleInspectCable}
              breakpoint={viewport.breakpoint}
            />
          )}

          <DossierDrawer
            selection={selection}
            onClose={() => {
              setSelection(null);
              setCompareCableBId(null);
            }}
            onSelect={(next) => {
              setSelection(next);
              setCompareCableBId(null);
            }}
            onFocusCable={handleFocusCable}
            onFocusStation={handleFocusStation}
            onLocateFault={handleLocateFault}
            onSimulateFromStation={handleSimulateFromStation}
            onCompareCable={handleOpenCompare}
            onScrubDistanceKm={setScrubDistanceKm}
            breakpoint={viewport.breakpoint}
            viewportHeight={viewport.height}
          />
        </main>
      </div>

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

      <CommandPalette
        isOpen={commandOpen}
        onClose={() => setCommandOpen(false)}
        onSelectCable={handleInspectCable}
        onSelectStation={handleInspectStation}
        onSelectFault={handleLocateFault}
        onSelectQuickRoute={handleQuickRoute}
      />

      <CableCompareModal
        cableAId={selection?.type === 'cable' ? selection.id : null}
        cableBId={compareCableBId}
        onChangeCableB={setCompareCableBId}
        onClose={() => setCompareCableBId(null)}
      />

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
            className="w-full max-w-[430px] border"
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
                  ['← / →', 'Cycle cables in Dossier (or scrub Bathymetry)'],
                  ['C', 'Compare selected cable side-by-side'],
                  ['L', 'Toggle Cartographic Layers popover'],
                  ['P', 'Toggle 0° Atlantic / 180° Pacific center'],
                  ['+ / − / 0', 'Zoom in, zoom out, or Fit All'],
                  ['Esc', 'Dismiss popover, modal, dossier, or reticle'],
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
