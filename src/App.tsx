import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  MapMode,
  OwnerFilter,
  PingRunSpec,
  VisualLens,
} from './data/types';
import { computeDiversePaths, computeOpticalPath } from './engine/opticalPhysics';
import { computeOptimalCenterLon, formatCoordinates } from './engine/projection';
import { useViewport } from './hooks/useViewport';
import type { PaletteActionId } from './components/CommandPalette';
import { DossierDrawer } from './components/DossierDrawer';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FooterBar } from './components/FooterBar';
import { SideRail } from './components/SideRail';
import { SubseaCanvas, type CameraTargetRequest } from './components/SubseaCanvas';
import { TopTelemetryBar } from './components/TopTelemetryBar';

const TIMELINE_MAX_YEAR = 2025;

// Route & modal code splitting (keeps main entry bundle lean < 380 kB)
const CableCompareModal = lazy(() =>
  import('./components/CableCompareModal').then((m) => ({ default: m.CableCompareModal }))
);
const CommandPalette = lazy(() =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette }))
);
const FaultLedger = lazy(() =>
  import('./components/FaultLedger').then((m) => ({ default: m.FaultLedger }))
);
const LatencyMatrix = lazy(() =>
  import('./components/LatencyMatrix').then((m) => ({ default: m.LatencyMatrix }))
);
const LatencySimulator = lazy(() =>
  import('./components/LatencySimulator').then((m) => ({ default: m.LatencySimulator }))
);
const SystemDirectory = lazy(() =>
  import('./components/SystemDirectory').then((m) => ({ default: m.SystemDirectory }))
);
const TimelineScrubber = lazy(() =>
  import('./components/TimelineScrubber').then((m) => ({ default: m.TimelineScrubber }))
);

const ACTIVE_FAULT_COUNT = FAULT_EVENTS.filter((f) => f.status !== 'REPAIRED').length;

function LazyViewFallback() {
  return (
    <div
      className="w-full h-full flex items-center justify-center mono-data text-[11px]"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-muted)' }}
    >
      LOADING TELEMETRY MODULE...
    </div>
  );
}

function readInitialUrlState() {
  if (typeof window === 'undefined') {
    return {
      view: 'atlas' as AppView,
      mapMode: '2d' as MapMode,
      visualLens: 'status' as VisualLens,
      ownerFilter: 'ALL' as OwnerFilter,
      selection: null as DossierSelection,
      compare: null as string | null,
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
    rawView === 'simulator' || rawView === 'ledger' || rawView === 'matrix'
      ? rawView
      : 'atlas';

  const mapMode: MapMode = params.get('mode') === 'globe' ? '3d' : '2d';

  const rawLens = params.get('lens');
  const visualLens: VisualLens =
    rawLens === 'capacity' || rawLens === 'vintage' ? rawLens : 'status';

  const rawOwner = params.get('owner')?.toUpperCase();
  const ownerFilter: OwnerFilter =
    rawOwner === 'GOOGLE' ||
    rawOwner === 'META' ||
    rawOwner === 'MICROSOFT' ||
    rawOwner === 'AMAZON' ||
    rawOwner === 'CONSORTIA'
      ? rawOwner
      : 'ALL';

  const cableParam = params.get('cable');
  const stationParam = params.get('station');
  let selection: DossierSelection = null;
  if (cableParam && CABLE_BY_ID.has(cableParam)) {
    selection = { type: 'cable', id: cableParam };
  } else if (stationParam && STATION_BY_ID.has(stationParam)) {
    selection = { type: 'station', id: stationParam };
  }

  const compareParam = params.get('compare');
  const compare =
    selection?.type === 'cable' &&
    compareParam &&
    compareParam !== selection.id &&
    CABLE_BY_ID.has(compareParam)
      ? compareParam
      : null;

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
    mapMode,
    visualLens,
    ownerFilter,
    selection,
    compare,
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
  const [mapMode, setMapMode] = useState<MapMode>(initial.mapMode);
  const [atlasFilter, setAtlasFilter] = useState<AtlasFilter>('ALL');
  const [visualLens, setVisualLens] = useState<VisualLens>(initial.visualLens);
  const [ownerFilter, setOwnerFilter] = useState<OwnerFilter>(initial.ownerFilter);
  const [selection, setSelection] = useState<DossierSelection>(initial.selection);
  const [compareCableBId, setCompareCableBId] = useState<string | null>(initial.compare);
  const [focusedFault, setFocusedFault] = useState<FaultEvent | null>(null);
  const [focusedCoord, setFocusedCoord] = useState<[number, number] | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [externalHoveredCableId, setExternalHoveredCableId] = useState<string | null>(null);
  const [measureActive, setMeasureActive] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [timelineYear, setTimelineYear] = useState<number>(TIMELINE_MAX_YEAR);
  const [layersToggleSeq, setLayersToggleSeq] = useState(0);
  const [exportPngSeq, setExportPngSeq] = useState(0);
  const [centerLon, setCenterLon] = useState<number>(initial.centerLon);
  const [manualCenterSeq, setManualCenterSeq] = useState(0);
  const [scrubDistanceKm, setScrubDistanceKm] = useState<number | null>(null);
  const [mobileMapExpanded, setMobileMapExpanded] = useState(false);
  const [liveStatus, setLiveStatus] = useState('');

  // Optical Path Simulator, Diversity & Chokepoint state
  const [originId, setOriginId] = useState<string>(initial.from);
  const [destinationId, setDestinationId] = useState<string>(initial.to);
  const [avoidFaulted, setAvoidFaulted] = useState<boolean>(initial.avoidFaults);
  const [includePlanned, setIncludePlanned] = useState<boolean>(initial.planned);
  const [fiberProfile, setFiberProfile] = useState<FiberProfileId>(initial.fiber);
  const [activeChokepointId, setActiveChokepointId] = useState<ChokepointId | null>(
    initial.chokepoint
  );
  const [selectedPathIndex, setSelectedPathIndex] = useState<number>(0);

  // Zero-re-render PING TRACE Photon Race state
  const pingRunSeqRef = useRef(0);
  const [pingRun, setPingRun] = useState<PingRunSpec | null>(null);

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

  const handleManualCenterLon = useCallback((lon: number) => {
    setCenterLon(lon);
    setManualCenterSeq((prev) => prev + 1);
    setLiveStatus(
      lon === 180
        ? 'Centered projection on 180° Pacific.'
        : lon === 0
        ? 'Centered projection on 0° Atlantic.'
        : `Centered projection on ${lon}° longitude.`
    );
  }, []);

  const handleMapModeChange = useCallback((nextMode: MapMode) => {
    setMapMode(nextMode);
    setLiveStatus(
      nextMode === '3d'
        ? 'Switched to 3D Orthographic Globe projection.'
        : 'Switched to 2D Natural Earth Vector Atlas.'
    );
  }, []);

  const handleToggleDirectory = useCallback(() => {
    setDirectoryOpen((prev) => {
      const next = !prev;
      if (next && (activeView === 'ledger' || activeView === 'matrix')) {
        setActiveView('atlas');
      }
      if (!next) {
        setExternalHoveredCableId(null);
      }
      return next;
    });
  }, [activeView]);

  const handleToggleTimeline = useCallback(() => {
    setTimelineOpen((prev) => {
      const next = !prev;
      if (next) {
        if (activeView !== 'atlas') setActiveView('atlas');
        setTimelineYear(TIMELINE_MAX_YEAR);
        setLiveStatus('Opened subsea backbone RFS history scrubber.');
      } else {
        setLiveStatus('Closed subsea backbone history scrubber.');
      }
      return next;
    });
  }, [activeView]);

  const handleToggleMeasure = useCallback(() => {
    setMeasureActive((prev) => {
      const next = !prev;
      if (next && (activeView === 'ledger' || activeView === 'matrix')) {
        setActiveView('atlas');
      }
      setLiveStatus(
        next
          ? 'Geodesic measure tool active. Click two points on the map.'
          : 'Exited geodesic measure tool.'
      );
      return next;
    });
  }, [activeView]);

  // Reset selected diversity path index when corridor inputs change
  useEffect(() => {
    setSelectedPathIndex(0);
  }, [originId, destinationId, avoidFaulted, includePlanned, fiberProfile, activeChokepointId]);

  // Compute Primary + Disjoint Backup + Tertiary diversity paths
  const diversePaths = useMemo(() => {
    if (activeView !== 'simulator') return null;
    return computeDiversePaths(originId, destinationId, {
      avoidFaulted,
      includePlanned,
      fiberProfile,
      chokepointId: activeChokepointId,
    });
  }, [
    activeView,
    originId,
    destinationId,
    avoidFaulted,
    includePlanned,
    fiberProfile,
    activeChokepointId,
  ]);

  const simulatedPath = useMemo(() => {
    if (!diversePaths || diversePaths.paths.length === 0) return null;
    return diversePaths.paths[selectedPathIndex] ?? diversePaths.paths[0] ?? null;
  }, [diversePaths, selectedPathIndex]);

  const diverseBackupPath = useMemo(() => {
    if (!diversePaths || diversePaths.paths.length < 2) return null;
    if (selectedPathIndex === 0) return diversePaths.paths[1] ?? null;
    return diversePaths.paths[0] ?? null;
  }, [diversePaths, selectedPathIndex]);

  const diverseTertiaryPath = useMemo(() => {
    if (!diversePaths || diversePaths.paths.length < 3) return null;
    if (selectedPathIndex === 2) return diversePaths.paths[1] ?? null;
    return diversePaths.paths[2] ?? null;
  }, [diversePaths, selectedPathIndex]);

  const failoverBaselinePath = useMemo(() => {
    if (
      activeView !== 'simulator' ||
      (!avoidFaulted && !activeChokepointId) ||
      !simulatedPath ||
      selectedPathIndex !== 0
    ) {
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
    selectedPathIndex,
    originId,
    destinationId,
    includePlanned,
    fiberProfile,
  ]);

  // Schedule single cleanup timeout for PING TRACE (ZERO React re-renders during flight)
  useEffect(() => {
    if (!pingRun) return;
    const timeoutId = window.setTimeout(() => {
      setPingRun((curr) => (curr && curr.id === pingRun.id ? null : curr));
    }, pingRun.animDurationMs + 80);
    return () => window.clearTimeout(timeoutId);
  }, [pingRun]);

  useEffect(() => {
    setPingRun(null);
  }, [
    activeView,
    originId,
    destinationId,
    avoidFaulted,
    includePlanned,
    fiberProfile,
    activeChokepointId,
    selectedPathIndex,
  ]);

  const handleTogglePingTrace = useCallback(() => {
    if (viewport.prefersReducedMotion || !simulatedPath) {
      setPingRun(null);
      return;
    }
    setPingRun((prev) => {
      if (prev) return null;
      pingRunSeqRef.current += 1;
      const totalRttMs = simulatedPath.operationalRttMs;
      const animDurationMs = Math.max(2200, Math.min(4800, totalRttMs * 22));
      return {
        id: pingRunSeqRef.current,
        startTimeMs: performance.now(),
        totalRttMs,
        animDurationMs,
      };
    });
  }, [simulatedPath, viewport.prefersReducedMotion]);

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
    if (activeView === 'matrix') {
      document.title = 'Global Latency Matrix — MERIDIAN';
      return;
    }
    if (activeView === 'ledger') {
      document.title = `Fault Ledger (${ACTIVE_FAULT_COUNT} Active) — MERIDIAN`;
      return;
    }
    document.title =
      mapMode === '3d'
        ? 'MERIDIAN 3D Globe — Global Subsea Fiber Observatory'
        : 'MERIDIAN — Global Subsea Fiber & Physical Internet Observatory';
  }, [activeView, mapMode, selection, simulatedPath, originId, destinationId]);

  // URL Deep-Link Synchronization
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams();
    if (activeView !== 'atlas') params.set('view', activeView);
    if (mapMode === '3d') params.set('mode', 'globe');
    if (visualLens !== 'status') params.set('lens', visualLens);
    if (ownerFilter !== 'ALL') params.set('owner', ownerFilter.toLowerCase());
    if (selection?.type === 'cable') {
      params.set('cable', selection.id);
      if (compareCableBId && compareCableBId !== selection.id) {
        params.set('compare', compareCableBId);
      }
    }
    if (selection?.type === 'station') params.set('station', selection.id);
    if (activeView === 'simulator' || activeView === 'matrix') {
      if (activeView === 'simulator') {
        params.set('from', originId);
        params.set('to', destinationId);
      }
      if (avoidFaulted) params.set('avoidFaults', '1');
      if (includePlanned) params.set('planned', '1');
      if (fiberProfile !== 'G654E') params.set('fiber', fiberProfile);
      if (activeChokepointId) params.set('chokepoint', activeChokepointId);
    }
    if (mapMode === '2d') {
      if (centerLon === 180) params.set('proj', 'pacific');
      else if (centerLon !== 0) params.set('proj', String(centerLon));
    }

    const query = params.toString();
    const nextUrl = `${window.location.pathname}${query ? `?${query}` : ''}`;
    window.history.replaceState(null, '', nextUrl);
  }, [
    activeView,
    mapMode,
    visualLens,
    ownerFilter,
    selection,
    compareCableBId,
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

  // Frame deep-linked cable or station automatically on initial mount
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
      if (activeView === 'ledger' || activeView === 'matrix') {
        setActiveView('atlas');
      }
      if (viewport.isMobile) {
        setDirectoryOpen(false);
      }
      setFocusedFault(null);
      setFocusedCoord(null);
      setCompareCableBId(null);
      setSelection({ type: 'cable', id: cableId });
      handleFocusCable(cableId);
      if (cable) setLiveStatus(`Inspecting ${cable.name} technical dossier.`);
    },
    [activeView, viewport.isMobile, handleFocusCable]
  );

  const handleInspectStation = useCallback(
    (stationId: string) => {
      const st = STATION_BY_ID.get(stationId);
      if (activeView === 'ledger' || activeView === 'matrix') {
        setActiveView('atlas');
      }
      setFocusedFault(null);
      setFocusedCoord(null);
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
      setDirectoryOpen(false);
      setFocusedCoord(null);
      setFocusedFault(fault);
      setSelection({ type: 'cable', id: fault.cableId });
      setCenterLon(computeOptimalCenterLon([fault.coordinates]));
      issueCameraRequest({ kind: 'point', lonLat: fault.coordinates, zoom: 4.4 });
      setLiveStatus(`Located ${fault.cause} fault on ${fault.cableName}.`);
    },
    [issueCameraRequest]
  );

  const handleSelectCoordinate = useCallback(
    (lonLat: [number, number]) => {
      setActiveView('atlas');
      setFocusedFault(null);
      setFocusedCoord(lonLat);
      setCenterLon(computeOptimalCenterLon([lonLat]));
      issueCameraRequest({ kind: 'point', lonLat, zoom: 3.8 });
      setLiveStatus(`Flew to WGS84 coordinate ${formatCoordinates(lonLat)}.`);
    },
    [issueCameraRequest]
  );

  const handleSelectChokepointFromPalette = useCallback((cpId: ChokepointId) => {
    setSelection(null);
    setCompareCableBId(null);
    setDirectoryOpen(false);
    setFocusedFault(null);
    setFocusedCoord(null);
    setActiveChokepointId(cpId);
    setActiveView('simulator');
    setLiveStatus(`Activated ${cpId} chokepoint stress test in Simulator.`);
  }, []);

  const handleExecutePaletteAction = useCallback(
    (action: PaletteActionId) => {
      if (action === 'toggle-3d') {
        if (activeView === 'ledger' || activeView === 'matrix') setActiveView('atlas');
        handleMapModeChange(mapMode === '2d' ? '3d' : '2d');
      } else if (action === 'lens-capacity') {
        if (activeView === 'ledger' || activeView === 'matrix') setActiveView('atlas');
        setVisualLens((prev) => (prev === 'capacity' ? 'status' : 'capacity'));
      } else if (action === 'open-matrix') {
        setSelection(null);
        setDirectoryOpen(false);
        setActiveView('matrix');
      } else if (action === 'toggle-measure') {
        handleToggleMeasure();
      } else if (action === 'toggle-history') {
        handleToggleTimeline();
      } else if (action === 'export-png') {
        if (activeView === 'ledger' || activeView === 'matrix') {
          setActiveView('atlas');
          requestAnimationFrame(() => setExportPngSeq((p) => p + 1));
        } else {
          setExportPngSeq((p) => p + 1);
        }
      }
    },
    [activeView, mapMode, handleMapModeChange, handleToggleMeasure, handleToggleTimeline]
  );

  const handleSimulateFromStation = useCallback(
    (stationId: string) => {
      setOriginId(stationId);
      if (destinationId === stationId) {
        setDestinationId(stationId === 'fra' ? 'nyc' : 'fra');
      }
      setSelection(null);
      setCompareCableBId(null);
      setDirectoryOpen(false);
      setFocusedFault(null);
      setFocusedCoord(null);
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
    setDirectoryOpen(false);
    setFocusedFault(null);
    setFocusedCoord(null);
    setActiveView('simulator');
    setLiveStatus(`Tracing optical path from ${orig.toUpperCase()} to ${dest.toUpperCase()}.`);
  }, []);

  const handleSelectCorridor = useCallback((orig: string, dest: string) => {
    setOriginId(orig);
    setDestinationId(dest);
    setLiveStatus(`Loaded corridor ${orig.toUpperCase()} to ${dest.toUpperCase()}.`);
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
        if (measureActive) {
          setMeasureActive(false);
          return;
        }
        if (directoryOpen) {
          setDirectoryOpen(false);
          setExternalHoveredCableId(null);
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
        if (focusedCoord) {
          setFocusedCoord(null);
          return;
        }
      }

      if (isEditable || commandOpen || compareCableBId) return;

      const lower = e.key.toLowerCase();
      if (e.key === '1') {
        setActiveView('atlas');
        setLiveStatus('Switched to Subsea Vector Atlas.');
      } else if (e.key === '2') {
        setActiveView('simulator');
        setDirectoryOpen(false);
        setLiveStatus('Switched to Optical Path Simulator.');
      } else if (e.key === '3') {
        setActiveView('ledger');
        setSelection(null);
        setDirectoryOpen(false);
        setLiveStatus('Switched to Fault and Outage Ledger.');
      } else if (e.key === '4') {
        setActiveView('matrix');
        setSelection(null);
        setDirectoryOpen(false);
        setLiveStatus('Switched to Global Exchange Latency Matrix.');
      } else if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
      } else if (lower === 'g') {
        handleMapModeChange(mapMode === '2d' ? '3d' : '2d');
      } else if (lower === 'm') {
        handleToggleMeasure();
      } else if (lower === 't') {
        handleToggleTimeline();
      } else if (lower === 'i') {
        handleToggleDirectory();
      } else if (lower === 'p') {
        handleManualCenterLon(Math.abs(centerLon) >= 90 ? 0 : 180);
      } else if (lower === 'l') {
        setLayersToggleSeq((prev) => prev + 1);
      } else if (lower === 'c' && selection?.type === 'cable') {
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
    measureActive,
    directoryOpen,
    selection,
    focusedFault,
    focusedCoord,
    mapMode,
    centerLon,
    handleFocusCable,
    handleOpenCompare,
    handleMapModeChange,
    handleToggleMeasure,
    handleToggleTimeline,
    handleToggleDirectory,
    handleManualCenterLon,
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
          if (view === 'ledger' || view === 'matrix') {
            setSelection(null);
            setDirectoryOpen(false);
          }
        }}
        directoryOpen={directoryOpen}
        onToggleDirectory={handleToggleDirectory}
        onOpenCommand={() => setCommandOpen(true)}
        breakpoint={viewport.breakpoint}
      />

      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        {viewport.isDesktop && (
          <SideRail
            activeView={activeView}
            onViewChange={(view) => {
              setActiveView(view);
              if (view === 'ledger' || view === 'matrix') {
                setSelection(null);
                setDirectoryOpen(false);
              }
            }}
            directoryOpen={directoryOpen}
            onToggleDirectory={handleToggleDirectory}
            onOpenShortcuts={() => setShortcutsOpen(true)}
            breakpoint={viewport.breakpoint}
          />
        )}

        <main
          className={`flex-1 min-w-0 min-h-0 flex relative overflow-hidden ${
            viewport.isMobile && activeView === 'simulator' ? 'flex-col' : 'flex-row'
          }`}
        >
          {/* Left Docked System Directory Index */}
          {showCanvas && directoryOpen && !(activeView === 'simulator' && !viewport.isDesktop) && (
            <Suspense fallback={null}>
              <SystemDirectory
                isOpen={directoryOpen}
                selectedCableId={selection?.type === 'cable' ? selection.id : null}
                ownerFilter={ownerFilter}
                onOwnerFilterChange={setOwnerFilter}
                onHoverCable={setExternalHoveredCableId}
                onSelectCable={handleInspectCable}
                onClose={() => {
                  setDirectoryOpen(false);
                  setExternalHoveredCableId(null);
                }}
                breakpoint={viewport.breakpoint}
              />
            </Suspense>
          )}

          {activeView === 'simulator' && !viewport.isMobile && !hideTabletSimForDossier && (
            <Suspense fallback={<LazyViewFallback />}>
              <LatencySimulator
                originId={originId}
                destinationId={destinationId}
                avoidFaulted={avoidFaulted}
                includePlanned={includePlanned}
                fiberProfile={fiberProfile}
                activeChokepointId={activeChokepointId}
                pingRun={pingRun}
                onChangeOrigin={setOriginId}
                onChangeDestination={setDestinationId}
                onSelectCorridor={handleSelectCorridor}
                onSwap={handleSwapHubs}
                onToggleAvoidFaulted={() => setAvoidFaulted((prev) => !prev)}
                onToggleIncludePlanned={() => setIncludePlanned((prev) => !prev)}
                onChangeFiberProfile={setFiberProfile}
                onChangeChokepoint={setActiveChokepointId}
                onTogglePingTrace={handleTogglePingTrace}
                result={simulatedPath}
                diversePaths={diversePaths}
                selectedPathIndex={selectedPathIndex}
                onSelectPathIndex={setSelectedPathIndex}
                failoverBaseline={failoverBaselinePath}
                onInspectCable={handleInspectCable}
                onInspectStation={handleInspectStation}
                onClose={() => setActiveView('atlas')}
                prefersReducedMotion={viewport.prefersReducedMotion}
                breakpoint={viewport.breakpoint}
              />
            </Suspense>
          )}

          {showCanvas && (
            <div
              className={
                viewport.isMobile && activeView === 'simulator'
                  ? `relative w-full shrink-0 border-b transition-[height] duration-150 ${
                      mobileMapExpanded ? 'h-[58%]' : 'h-[34%]'
                    }`
                  : 'relative flex-1 min-w-0 h-full'
              }
              style={{ borderColor: 'var(--border-hairline)' }}
            >
              <ErrorBoundary scopeLabel="CARTOGRAPHIC ENGINE INTERRUPTED">
                <SubseaCanvas
                  mapMode={mapMode}
                  onMapModeChange={handleMapModeChange}
                  selection={selection}
                  compareCableId={compareCableBId}
                  externalHoveredCableId={externalHoveredCableId}
                  onSelect={(next) => {
                    setSelection(next);
                    setCompareCableBId(null);
                    setFocusedFault(null);
                    setFocusedCoord(null);
                  }}
                  atlasFilter={atlasFilter}
                  onFilterChange={setAtlasFilter}
                  visualLens={visualLens}
                  onVisualLensChange={setVisualLens}
                  ownerFilter={ownerFilter}
                  onOwnerFilterChange={setOwnerFilter}
                  timelineYear={timelineOpen ? timelineYear : null}
                  timelineOpen={timelineOpen}
                  onToggleTimeline={handleToggleTimeline}
                  measureActive={measureActive}
                  onToggleMeasure={handleToggleMeasure}
                  simulatedPath={simulatedPath}
                  diverseBackupPath={diverseBackupPath}
                  diverseTertiaryPath={diverseTertiaryPath}
                  failoverBaselinePath={failoverBaselinePath}
                  activeChokepointId={activeView === 'simulator' ? activeChokepointId : null}
                  pingRun={pingRun}
                  focusedFault={focusedFault}
                  focusedCoord={focusedCoord}
                  onSelectFaultPin={handleLocateFault}
                  onClearFaultFocus={() => setFocusedFault(null)}
                  onClearFocusedCoord={() => setFocusedCoord(null)}
                  cameraRequest={cameraRequest}
                  centerLon={centerLon}
                  manualCenterSeq={manualCenterSeq}
                  onManualCenterLon={handleManualCenterLon}
                  onAutoCenterLon={setCenterLon}
                  layersToggleSeq={layersToggleSeq}
                  exportPngSeq={exportPngSeq}
                  scrubDistanceKm={scrubDistanceKm}
                  rightInsetPx={desktopDrawerInsetPx}
                  isMobile={viewport.isMobile}
                  isTablet={viewport.isTablet}
                  prefersReducedMotion={viewport.prefersReducedMotion}
                />
              </ErrorBoundary>

              {timelineOpen && activeView === 'atlas' && (
                <Suspense fallback={null}>
                  <TimelineScrubber
                    selectedYear={timelineYear}
                    onChangeYear={setTimelineYear}
                    onClose={() => setTimelineOpen(false)}
                    rightInsetPx={desktopDrawerInsetPx}
                    isMobile={viewport.isMobile}
                    prefersReducedMotion={viewport.prefersReducedMotion}
                  />
                </Suspense>
              )}
            </div>
          )}

          {activeView === 'simulator' && viewport.isMobile && (
            <div className="flex-1 min-h-0 w-full overflow-hidden">
              <Suspense fallback={<LazyViewFallback />}>
                <LatencySimulator
                  originId={originId}
                  destinationId={destinationId}
                  avoidFaulted={avoidFaulted}
                  includePlanned={includePlanned}
                  fiberProfile={fiberProfile}
                  activeChokepointId={activeChokepointId}
                  pingRun={pingRun}
                  onChangeOrigin={setOriginId}
                  onChangeDestination={setDestinationId}
                  onSelectCorridor={handleSelectCorridor}
                  onSwap={handleSwapHubs}
                  onToggleAvoidFaulted={() => setAvoidFaulted((prev) => !prev)}
                  onToggleIncludePlanned={() => setIncludePlanned((prev) => !prev)}
                  onChangeFiberProfile={setFiberProfile}
                  onChangeChokepoint={setActiveChokepointId}
                  onTogglePingTrace={handleTogglePingTrace}
                  result={simulatedPath}
                  diversePaths={diversePaths}
                  selectedPathIndex={selectedPathIndex}
                  onSelectPathIndex={setSelectedPathIndex}
                  failoverBaseline={failoverBaselinePath}
                  onInspectCable={handleInspectCable}
                  onInspectStation={handleInspectStation}
                  mobileMapExpanded={mobileMapExpanded}
                  onToggleMobileMapExpanded={() => setMobileMapExpanded((prev) => !prev)}
                  prefersReducedMotion={viewport.prefersReducedMotion}
                  breakpoint={viewport.breakpoint}
                />
              </Suspense>
            </div>
          )}

          {activeView === 'matrix' && (
            <Suspense fallback={<LazyViewFallback />}>
              <LatencyMatrix
                avoidFaulted={avoidFaulted}
                includePlanned={includePlanned}
                fiberProfile={fiberProfile}
                activeChokepointId={activeChokepointId}
                onToggleAvoidFaulted={() => setAvoidFaulted((prev) => !prev)}
                onChangeChokepoint={setActiveChokepointId}
                onSelectPair={handleQuickRoute}
                breakpoint={viewport.breakpoint}
              />
            </Suspense>
          )}

          {activeView === 'ledger' && (
            <Suspense fallback={<LazyViewFallback />}>
              <FaultLedger
                onLocateFault={handleLocateFault}
                onInspectCable={handleInspectCable}
                breakpoint={viewport.breakpoint}
              />
            </Suspense>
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

      {viewport.isMobile ? (
        <SideRail
          activeView={activeView}
          onViewChange={(view) => {
            setActiveView(view);
            if (view === 'ledger' || view === 'simulator' || view === 'matrix') {
              setSelection(null);
              setDirectoryOpen(false);
            }
          }}
          directoryOpen={directoryOpen}
          onToggleDirectory={handleToggleDirectory}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          breakpoint={viewport.breakpoint}
        />
      ) : (
        <FooterBar breakpoint={viewport.breakpoint} />
      )}

      {commandOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            isOpen={commandOpen}
            onClose={() => setCommandOpen(false)}
            onSelectCable={handleInspectCable}
            onSelectStation={handleInspectStation}
            onSelectFault={handleLocateFault}
            onSelectQuickRoute={handleQuickRoute}
            onSelectCoordinate={handleSelectCoordinate}
            onSelectChokepoint={handleSelectChokepointFromPalette}
            onExecuteAction={handleExecutePaletteAction}
          />
        </Suspense>
      )}

      {compareCableBId && (
        <Suspense fallback={null}>
          <CableCompareModal
            cableAId={selection?.type === 'cable' ? selection.id : null}
            cableBId={compareCableBId}
            onChangeCableB={setCompareCableBId}
            onClose={() => setCompareCableBId(null)}
          />
        </Suspense>
      )}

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
            className="w-full max-w-[440px] border"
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
              className="p-4 flex flex-col gap-2 text-[13px]"
              style={{ color: 'var(--text-secondary)' }}
            >
              {(
                [
                  ['⌘K / Ctrl+K', 'Open universal command & coordinate palette'],
                  ['1 / 2 / 3 / 4', 'Switch Atlas / Simulator / Ledger / Latency Matrix'],
                  ['G', 'Toggle 2D Vector Atlas / 3D Orthographic Globe'],
                  ['M', 'Toggle Great-Circle Geodesic Measure tool'],
                  ['T', 'Toggle 2016–2025 Backbone History scrubber'],
                  ['I', 'Toggle System Directory index panel'],
                  ['L', 'Toggle Layers, Analytical Lenses & PNG Export'],
                  ['P', 'Toggle 0° Atlantic / 180° Pacific center (2D)'],
                  ['C', 'Compare selected cable side-by-side'],
                  ['← / →', 'Cycle cables in Dossier (or scrub Bathymetry)'],
                  ['+ / − / 0', 'Zoom in, zoom out, or Fit All'],
                  ['Esc', 'Dismiss popover, tool, modal, dossier, or reticle'],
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
