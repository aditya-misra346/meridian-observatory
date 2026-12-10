import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { geoCircle, geoGraticule, geoPath, type GeoPermissibleObjects } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import land110mRaw from 'world-atlas/land-110m.json';
import { Clock, Crosshair, Download, Layers, Minus, Plus, RotateCw, Ruler, X } from 'lucide-react';
import {
  SUBSEA_CABLES,
  CABLE_BY_ID,
  getCableAllStationIds,
  getCableAllWaypointChains,
} from '../data/cables';
import { CHOKEPOINT_BY_ID } from '../data/chokepoints';
import { FAULT_EVENTS } from '../data/faults';
import { LANDING_STATIONS, STATION_BY_ID } from '../data/stations';
import { TECTONIC_FEATURES } from '../data/tectonics';
import type {
  AtlasFilter,
  CanvasLayerVisibility,
  ChokepointId,
  DossierSelection,
  FaultEvent,
  MapMode,
  OwnerFilter,
  PingRunSpec,
  VisualLens,
} from '../data/types';
import { matchesOwnerFilter, type OpticalPathResult } from '../engine/opticalPhysics';
import { buildNightHemisphereGeo } from '../engine/solar';
import {
  GLOBE_MAX_ZOOM,
  GLOBE_MIN_ZOOM,
  INITIAL_GLOBE,
  INITIAL_TRANSFORM,
  MAX_ZOOM,
  MIN_ZOOM,
  buildGeodesicChains,
  buildGeodesicMeasurement,
  clampGlobeLat,
  clampGlobeZoom,
  clampTransform,
  computeBoundsTransform,
  computeFlyToTransform,
  computeGeoCentroid,
  computeScaleBar,
  createBaseProjection,
  createOrthographicProjection,
  formatCoordinates,
  interpolateAlongRoute,
  interpolateCoordAtDistanceKm,
  isPointVisibleOnGlobe,
  normalizeLon,
  projectChainsToScreen,
  projectToScreen,
  screenToGeo,
  zoomAtPoint,
  type CameraTransform,
  type GeodesicMeasurement,
  type GlobeState,
  type ScaleBarSpec,
} from '../engine/projection';
import {
  buildProjectedCableGeometry,
  hitTestCables,
  hitTestFaults,
  hitTestStations,
  type ProjectedCableGeometry,
  type ProjectedFaultNode,
  type ProjectedStationNode,
} from '../engine/hitTest';

export interface CameraTargetRequest {
  id: number;
  kind: 'point' | 'bounds' | 'reset' | 'zoomDelta';
  lonLat?: [number, number];
  zoom?: number;
  zoomFactor?: number;
  waypoints?: [number, number][];
}

interface SubseaCanvasProps {
  mapMode: MapMode;
  onMapModeChange: (mode: MapMode) => void;
  selection: DossierSelection;
  compareCableId: string | null;
  externalHoveredCableId: string | null;
  onSelect: (selection: DossierSelection) => void;
  atlasFilter: AtlasFilter;
  onFilterChange: (filter: AtlasFilter) => void;
  visualLens: VisualLens;
  onVisualLensChange: (lens: VisualLens) => void;
  ownerFilter: OwnerFilter;
  onOwnerFilterChange: (filter: OwnerFilter) => void;
  timelineYear: number | null;
  timelineOpen: boolean;
  onToggleTimeline: () => void;
  measureActive: boolean;
  onToggleMeasure: () => void;
  simulatedPath: OpticalPathResult | null;
  diverseBackupPath: OpticalPathResult | null;
  diverseTertiaryPath: OpticalPathResult | null;
  failoverBaselinePath: OpticalPathResult | null;
  activeChokepointId: ChokepointId | null;
  pingRun: PingRunSpec | null;
  focusedFault: FaultEvent | null;
  focusedCoord: [number, number] | null;
  onSelectFaultPin: (fault: FaultEvent) => void;
  onClearFaultFocus: () => void;
  onClearFocusedCoord: () => void;
  cameraRequest: CameraTargetRequest | null;
  centerLon: number;
  manualCenterSeq: number;
  onManualCenterLon: (lon: number) => void;
  onAutoCenterLon: (lon: number) => void;
  layersToggleSeq: number;
  exportPngSeq: number;
  scrubDistanceKm: number | null;
  rightInsetPx: number;
  isMobile: boolean;
  isTablet: boolean;
  prefersReducedMotion: boolean;
}

const LAND_110M_GEO: GeoPermissibleObjects = feature(
  land110mRaw as unknown as Topology<{ land: GeometryCollection }>,
  (land110mRaw as unknown as Topology<{ land: GeometryCollection }>).objects.land
) as unknown as GeoPermissibleObjects;

const GRATICULE_15 = geoGraticule().step([15, 15])();
const ACTIVE_FAULTS = FAULT_EVENTS.filter((f) => f.status !== 'REPAIRED');
const FAULT_BY_ID = new Map<string, FaultEvent>(FAULT_EVENTS.map((f) => [f.id, f]));

const CABLE_CHAINS = new Map<string, [number, number][][]>(
  SUBSEA_CABLES.map((cable) => {
    const allRaw = getCableAllWaypointChains(cable);
    const densified: [number, number][][] = [];
    for (const wp of allRaw) {
      for (const c of buildGeodesicChains(wp, 4)) densified.push(c);
    }
    return [cable.id, densified];
  })
);

const TECTONIC_CHAINS = TECTONIC_FEATURES.map((feat) => ({
  feature: feat,
  chains: buildGeodesicChains(feat.waypoints, 3),
}));

const ALL_BRANCHING_UNITS = SUBSEA_CABLES.flatMap((cable) =>
  (cable.branches ?? []).map((br) => ({
    id: br.id,
    cableId: cable.id,
    coords: br.branchingUnitCoords,
  }))
);

interface HoverTarget {
  type: 'cable' | 'station' | 'fault';
  id: string;
  x: number;
  y: number;
}

function drawPolylineChains(
  ctx: CanvasRenderingContext2D,
  chains: [number, number][][]
): void {
  ctx.beginPath();
  for (const chain of chains) {
    const first = chain[0];
    if (!first) continue;
    ctx.moveTo(first[0], first[1]);
    for (let i = 1; i < chain.length; i++) {
      const pt = chain[i];
      if (pt) ctx.lineTo(pt[0], pt[1]);
    }
  }
}

function drawRepeaterTicks(
  ctx: CanvasRenderingContext2D,
  chains: [number, number][][],
  spacingPx = 22
): void {
  ctx.beginPath();
  for (const chain of chains) {
    let accum = spacingPx * 0.5;
    for (let i = 0; i < chain.length - 1; i++) {
      const a = chain[i];
      const b = chain[i + 1];
      if (!a || !b) continue;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const segLen = Math.hypot(dx, dy);
      if (segLen < 0.5) continue;

      const nx = -dy / segLen;
      const ny = dx / segLen;

      let distAlong = accum;
      while (distAlong <= segLen) {
        const t = distAlong / segLen;
        const px = a[0] + dx * t;
        const py = a[1] + dy * t;
        ctx.moveTo(px - nx * 2.5, py - ny * 2.5);
        ctx.lineTo(px + nx * 2.5, py + ny * 2.5);
        distAlong += spacingPx;
      }
      accum = distAlong - segLen;
    }
  }
  ctx.strokeStyle = 'rgba(255, 176, 136, 0.55)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

const MINIMAP_W = 144;
const MINIMAP_H = 74;

export function SubseaCanvas({
  mapMode,
  onMapModeChange,
  selection,
  compareCableId,
  externalHoveredCableId,
  onSelect,
  atlasFilter,
  onFilterChange,
  visualLens,
  onVisualLensChange,
  ownerFilter,
  onOwnerFilterChange,
  timelineYear,
  timelineOpen,
  onToggleTimeline,
  measureActive,
  onToggleMeasure,
  simulatedPath,
  diverseBackupPath,
  diverseTertiaryPath,
  failoverBaselinePath,
  activeChokepointId,
  pingRun,
  focusedFault,
  focusedCoord,
  onSelectFaultPin,
  onClearFaultFocus,
  onClearFocusedCoord,
  cameraRequest,
  centerLon,
  manualCenterSeq,
  onManualCenterLon,
  onAutoCenterLon,
  layersToggleSeq,
  exportPngSeq,
  scrubDistanceKm,
  rightInsetPx,
  isMobile,
  isTablet,
  prefersReducedMotion,
}: SubseaCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const miniMapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const layersPopoverRef = useRef<HTMLDivElement | null>(null);
  const coordsTextRef = useRef<HTMLSpanElement | null>(null);
  const globeCtrRef = useRef<HTMLSpanElement | null>(null);
  const prevMapModeRef = useRef<MapMode>(mapMode);
  const lastExportSeqRef = useRef<number>(exportPngSeq);
  const [globeSpin, setGlobeSpin] = useState(false);

  // 3-Tier Offscreen Canvases
  const geoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const networkCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const geoCacheKeyRef = useRef<string>('');
  const networkCacheKeyRef = useRef<string>('');

  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 1200,
    height: 760,
  });
  const [dpr, setDpr] = useState<number>(() =>
    typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1
  );
  const [zoomVal, setZoomVal] = useState(1.0);
  const [scaleBar, setScaleBar] = useState<ScaleBarSpec>({
    widthPx: 64,
    labelKm: '2,000 km',
  });
  const [hoverTarget, setHoverTarget] = useState<HoverTarget | null>(null);
  const [land50mGeo, setLand50mGeo] = useState<GeoPermissibleObjects | null>(null);
  const [layersOpen, setLayersOpen] = useState(false);
  const [terminatorBucket, setTerminatorBucket] = useState(() => Math.floor(Date.now() / 60000));
  const [layers, setLayers] = useState<CanvasLayerVisibility>({
    graticule: true,
    tectonics: true,
    terminator: true,
    labels: true,
    faultPins: true,
    crosshair: true,
  });

  // Geodesic Measure Ruler State
  const [measurePoints, setMeasurePoints] = useState<
    { a: [number, number] | null; b: [number, number] | null }
  >({ a: null, b: null });

  const measurement = useMemo<GeodesicMeasurement | null>(() => {
    if (!measurePoints.a || !measurePoints.b) return null;
    return buildGeodesicMeasurement(measurePoints.a, measurePoints.b);
  }, [measurePoints]);

  // Clear measurement points when exiting measure mode
  useEffect(() => {
    if (!measureActive) {
      setMeasurePoints({ a: null, b: null });
    }
  }, [measureActive]);

  // Dynamic Display DPR Listener (Retina <-> External Monitor docking)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let mq: MediaQueryList | null = null;
    const listen = () => {
      const currentDpr = Math.min(window.devicePixelRatio || 1, 2);
      setDpr(currentDpr);
      mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      mq.addEventListener('change', handleDprChange, { once: true });
    };
    const handleDprChange = () => {
      geoCacheKeyRef.current = '';
      networkCacheKeyRef.current = '';
      listen();
    };
    listen();
    return () => {
      mq?.removeEventListener('change', handleDprChange);
    };
  }, []);

  // Update solar terminator once per minute
  useEffect(() => {
    const id = window.setInterval(() => {
      setTerminatorBucket(Math.floor(Date.now() / 60000));
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  const nightHemisphereGeo = useMemo(
    () => buildNightHemisphereGeo(new Date(terminatorBucket * 60000)),
    [terminatorBucket]
  );

  const lastLayersSeqRef = useRef(layersToggleSeq);
  useEffect(() => {
    if (layersToggleSeq !== lastLayersSeqRef.current) {
      lastLayersSeqRef.current = layersToggleSeq;
      setLayersOpen((prev) => !prev);
    }
  }, [layersToggleSeq]);

  useEffect(() => {
    if (!layersOpen) return;
    const handlePointerDownOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (layersPopoverRef.current && target && !layersPopoverRef.current.contains(target)) {
        setLayersOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setLayersOpen(false);
      }
    };
    window.addEventListener('pointerdown', handlePointerDownOutside);
    window.addEventListener('keydown', handleEsc, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDownOutside);
      window.removeEventListener('keydown', handleEsc, true);
    };
  }, [layersOpen]);

  // Camera state refs for both 2D Flat Atlas and 3D Orthographic Globe
  const transformRef = useRef<CameraTransform>(INITIAL_TRANSFORM);
  const globeRef = useRef<GlobeState>({ ...INITIAL_GLOBE });
  const lastHandledCameraReqIdRef = useRef<number>(0);
  const lastManualCenterSeqRef = useRef<number>(manualCenterSeq);

  const fly2dRef = useRef<{
    start: CameraTransform;
    end: CameraTransform;
    startTime: number;
    durationMs: number;
  } | null>(null);
  const fly3dRef = useRef<{
    start: GlobeState;
    end: GlobeState;
    startTime: number;
    durationMs: number;
  } | null>(null);

  const velocityRef = useRef<{ vx: number; vy: number }>({ vx: 0, vy: 0 });
  const isInteractingRef = useRef(false);
  const miniMapDraggingRef = useRef(false);
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    lastMoveTime: number;
    moved: boolean;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    lastMoveTime: 0,
    moved: false,
  });
  const pinchStateRef = useRef<{
    active: boolean;
    lastDist: number;
    lastMidX: number;
    lastMidY: number;
  }>({
    active: false,
    lastDist: 0,
    lastMidX: 0,
    lastMidY: 0,
  });
  const lastTapRef = useRef<{ time: number; x: number; y: number }>({
    time: 0,
    x: 0,
    y: 0,
  });
  const pointerScreenRef = useRef<{ x: number; y: number } | null>(null);

  const hoveredCableRef = useRef<string | null>(null);
  const hoveredStationRef = useRef<string | null>(null);
  const hoveredFaultRef = useRef<string | null>(null);

  const projectedCablesRef = useRef<ProjectedCableGeometry[]>([]);
  const projectedStationsRef = useRef<ProjectedStationNode[]>([]);
  const projectedFaultsRef = useRef<ProjectedFaultNode[]>([]);
  const cableScreenChainsMapRef = useRef<Map<string, [number, number][][]>>(new Map());
  const rafIdRef = useRef<number | null>(null);
  const loading50mRef = useRef(false);

  const flatProjection = useMemo(
    () => createBaseProjection(size.width, size.height, centerLon),
    [size.width, size.height, centerLon]
  );

  const miniMapProjection = useMemo(
    () => createBaseProjection(MINIMAP_W, MINIMAP_H, centerLon),
    [centerLon]
  );

  // Active projection getter for current 2D or 3D frame
  const getActiveProjection = useCallback(() => {
    if (mapMode === '3d') {
      return createOrthographicProjection(size.width, size.height, globeRef.current, rightInsetPx);
    }
    return flatProjection;
  }, [mapMode, size.width, size.height, rightInsetPx, flatProjection]);

  const simulatedChains = useMemo(() => {
    if (!simulatedPath) return [];
    const out: [number, number][][] = [];
    for (const seg of simulatedPath.routeWaypoints) {
      for (const c of buildGeodesicChains(seg, 5)) out.push(c);
    }
    return out;
  }, [simulatedPath]);

  const failoverChains = useMemo(() => {
    if (!failoverBaselinePath) return [];
    const out: [number, number][][] = [];
    for (const seg of failoverBaselinePath.routeWaypoints) {
      for (const c of buildGeodesicChains(seg, 4)) out.push(c);
    }
    return out;
  }, [failoverBaselinePath]);

  const diverseBackupChains = useMemo(() => {
    if (!diverseBackupPath) return [];
    const out: [number, number][][] = [];
    for (const seg of diverseBackupPath.routeWaypoints) {
      for (const c of buildGeodesicChains(seg, 4)) out.push(c);
    }
    return out;
  }, [diverseBackupPath]);

  const diverseTertiaryChains = useMemo(() => {
    if (!diverseTertiaryPath) return [];
    const out: [number, number][][] = [];
    for (const seg of diverseTertiaryPath.routeWaypoints) {
      for (const c of buildGeodesicChains(seg, 4)) out.push(c);
    }
    return out;
  }, [diverseTertiaryPath]);

  const greatCircleChains = useMemo(() => {
    if (!simulatedPath) return [];
    return [simulatedPath.greatCircleWaypoints];
  }, [simulatedPath]);

  const chokepointCircleGeo = useMemo<GeoPermissibleObjects | null>(() => {
    if (!activeChokepointId) return null;
    const cp = CHOKEPOINT_BY_ID.get(activeChokepointId);
    if (!cp) return null;
    const radiusDeg = (cp.radiusKm / 6371.0088) * (180 / Math.PI);
    return geoCircle().center(cp.coordinates).radius(radiusDeg).precision(2)() as unknown as GeoPermissibleObjects;
  }, [activeChokepointId]);

  const visibleCables = useMemo(() => {
    if (atlasFilter === 'ALL') return SUBSEA_CABLES;
    if (atlasFilter === 'ACTIVE') {
      return SUBSEA_CABLES.filter((c) => c.status === 'ACTIVE');
    }
    return SUBSEA_CABLES.filter((c) => c.status === 'FAULT' || c.status === 'DEGRADED');
  }, [atlasFilter]);

  const scrubCoord = useMemo<[number, number] | null>(() => {
    if (scrubDistanceKm === null || selection?.type !== 'cable') return null;
    const cable = CABLE_BY_ID.get(selection.id);
    if (!cable) return null;
    return interpolateCoordAtDistanceKm(cable.waypoints, scrubDistanceKm, cable.lengthKm);
  }, [scrubDistanceKm, selection]);

  const maybeLoad50mLand = useCallback(
    (k: number) => {
      if (k >= 2.0 && !land50mGeo && !loading50mRef.current) {
        loading50mRef.current = true;
        void fetch('/assets/geo/land-50m.json')
          .then((res) => {
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.json();
          })
          .then((topo: Topology<{ land: GeometryCollection }>) => {
            const geo = feature(topo, topo.objects.land) as unknown as GeoPermissibleObjects;
            setLand50mGeo(geo);
          })
          .catch(() => {
            loading50mRef.current = false;
          });
      }
    },
    [land50mGeo]
  );

  // Measure container size via ResizeObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const syncHudScale = useCallback(() => {
    if (mapMode === '3d') {
      const g = globeRef.current;
      setZoomVal(g.zoom);
      const ortho = createOrthographicProjection(size.width, size.height, g, rightInsetPx);
      setScaleBar(computeScaleBar(ortho, INITIAL_TRANSFORM, size.width, size.height, rightInsetPx));
    } else {
      const t = transformRef.current;
      setZoomVal(t.k);
      setScaleBar(computeScaleBar(flatProjection, t, size.width, size.height, rightInsetPx));
    }
  }, [mapMode, flatProjection, size.width, size.height, rightInsetPx]);

  useEffect(() => {
    transformRef.current = clampTransform(transformRef.current, size.width, size.height);
    syncHudScale();
  }, [size.width, size.height, flatProjection, mapMode, syncHudScale]);

  const hasAnimatedOverlay = Boolean(
    !prefersReducedMotion &&
      (selection?.type === 'cable' ||
        simulatedPath !== null ||
        focusedFault !== null ||
        focusedCoord !== null ||
        pingRun !== null ||
        (mapMode === '3d' && globeSpin))
  );

  // Seamless 2D <-> 3D geographic center continuity on projection switch
  useEffect(() => {
    if (prevMapModeRef.current === mapMode) return;
    const prev = prevMapModeRef.current;
    prevMapModeRef.current = mapMode;
    fly2dRef.current = null;
    fly3dRef.current = null;
    velocityRef.current = { vx: 0, vy: 0 };

    if (prev === '2d' && mapMode === '3d') {
      const cx = Math.max(size.width - rightInsetPx, 200) * 0.5;
      const cy = size.height * 0.5;
      const centerGeo = screenToGeo(flatProjection, transformRef.current, cx, cy);
      if (centerGeo) {
        globeRef.current = {
          lon: normalizeLon(centerGeo[0]),
          lat: clampGlobeLat(centerGeo[1]),
          zoom: clampGlobeZoom(Math.max(1.0, Math.min(2.2, transformRef.current.k * 0.72))),
        };
      }
    } else if (prev === '3d' && mapMode === '2d') {
      const gLon = Math.round(globeRef.current.lon);
      setGlobeSpin(false);
      onAutoCenterLon(Math.abs(gLon) <= 45 ? 0 : Math.abs(gLon) >= 135 ? 180 : gLon);
    }
  }, [mapMode, flatProjection, size.width, size.height, rightInsetPx, onAutoCenterLon]);

  // 1-Click HiDPI Cartographic PNG Snapshot Export with Swiss Title Block
  const exportMapPng = useCallback(() => {
    const srcCanvas = canvasRef.current;
    if (!srcCanvas || size.width <= 0 || size.height <= 0) return;

    const footerH = 44;
    const out = document.createElement('canvas');
    out.width = srcCanvas.width;
    out.height = srcCanvas.height + Math.round(footerH * dpr);
    const octx = out.getContext('2d');
    if (!octx) return;

    octx.drawImage(srcCanvas, 0, 0);

    octx.save();
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    octx.fillStyle = '#111114';
    octx.fillRect(0, size.height, size.width, footerH);
    octx.strokeStyle = '#222228';
    octx.lineWidth = 1;
    octx.beginPath();
    octx.moveTo(0, size.height + 0.5);
    octx.lineTo(size.width, size.height + 0.5);
    octx.stroke();

    // Accent square + title
    octx.fillStyle = '#FF5500';
    octx.fillRect(14, size.height + 18, 6, 6);
    octx.font = '600 12px "Geist Variable", "Geist", sans-serif';
    octx.fillStyle = '#F2F2F5';
    octx.textBaseline = 'middle';
    octx.fillText('MERIDIAN // SUBSEA ATLAS', 28, size.height + 21);

    const modeTag = `${mapMode === '3d' ? '3D ORTHOGRAPHIC' : `2D NATURAL EARTH (${centerLon}°)`} · LENS ${visualLens.toUpperCase()} · ${scaleBar.labelKm} · ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`;
    octx.font = '400 10px "JetBrains Mono Variable", "JetBrains Mono", monospace';
    octx.fillStyle = '#9494A3';
    const rightText = 'Made by Aditya Misra';
    const rightW = octx.measureText(rightText).width;
    octx.fillText(rightText, size.width - rightW - 14, size.height + 21);
    if (size.width >= 760) {
      octx.fillStyle = '#585866';
      octx.fillText(modeTag, 215, size.height + 21);
    }
    octx.restore();

    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    const a = document.createElement('a');
    a.href = out.toDataURL('image/png');
    a.download = `meridian-atlas-${stamp}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, [size.width, size.height, dpr, mapMode, centerLon, visualLens, scaleBar.labelKm]);

  useEffect(() => {
    if (exportPngSeq !== lastExportSeqRef.current) {
      lastExportSeqRef.current = exportPngSeq;
      exportMapPng();
    }
  }, [exportPngSeq, exportMapPng]);

  const renderFrameRef = useRef<(timestamp: number) => void>(() => {});

  const requestDraw = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = requestAnimationFrame((ts) => {
      rafIdRef.current = null;
      renderFrameRef.current(ts);
    });
  }, []);

  // Reset camera cleanly when user manually toggles 0° ATL <-> 180° PAC (Fix Bug #5)
  useEffect(() => {
    if (manualCenterSeq === lastManualCenterSeqRef.current) return;
    lastManualCenterSeqRef.current = manualCenterSeq;
    fly2dRef.current = null;
    velocityRef.current = { vx: 0, vy: 0 };
    if (mapMode === '3d') {
      globeRef.current = { lon: centerLon, lat: 15, zoom: 1.0 };
    } else {
      transformRef.current = INITIAL_TRANSFORM;
    }
    syncHudScale();
    requestDraw();
  }, [manualCenterSeq, centerLon, mapMode, syncHudScale, requestDraw]);

  // Draw Spatial Mini-Map Inset (2D mode when zoom >= 2.2x)
  const drawMiniMap = useCallback(() => {
    const mini = miniMapCanvasRef.current;
    if (!mini) return;
    const ctx = mini.getContext('2d');
    if (!ctx) return;

    const tw = Math.round(MINIMAP_W * dpr);
    const th = Math.round(MINIMAP_H * dpr);
    if (mini.width !== tw || mini.height !== th) {
      mini.width = tw;
      mini.height = th;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#09090B';
    ctx.fillRect(0, 0, MINIMAP_W, MINIMAP_H);

    const pGen = geoPath(miniMapProjection, ctx);
    ctx.beginPath();
    pGen(LAND_110M_GEO);
    ctx.fillStyle = '#18181C';
    ctx.fill();
    ctx.strokeStyle = '#262630';
    ctx.lineWidth = 0.6;
    ctx.stroke();

    const miniTransform: CameraTransform = { k: 1, tx: 0, ty: 0 };
    if (simulatedChains.length > 0) {
      const sc = projectChainsToScreen(miniMapProjection, miniTransform, simulatedChains, MINIMAP_W, 2);
      drawPolylineChains(ctx, sc);
      ctx.strokeStyle = '#FF5500';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else if (selection?.type === 'cable') {
      const raw = CABLE_CHAINS.get(selection.id);
      if (raw) {
        const sc = projectChainsToScreen(miniMapProjection, miniTransform, raw, MINIMAP_W, 2);
        drawPolylineChains(ctx, sc);
        ctx.strokeStyle = '#FF5500';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    const t = transformRef.current;
    const visW = Math.max(size.width - rightInsetPx, 100);
    const vx0 = ((0 - t.tx) / t.k / size.width) * MINIMAP_W;
    const vy0 = ((0 - t.ty) / t.k / size.height) * MINIMAP_H;
    const vw = (visW / t.k / size.width) * MINIMAP_W;
    const vh = (size.height / t.k / size.height) * MINIMAP_H;

    ctx.fillStyle = 'rgba(255, 85, 0, 0.12)';
    ctx.fillRect(vx0, vy0, vw, vh);
    ctx.strokeStyle = '#FF5500';
    ctx.lineWidth = 1;
    ctx.strokeRect(vx0 + 0.5, vy0 + 0.5, Math.max(4, vw - 1), Math.max(4, vh - 1));

    ctx.restore();
  }, [dpr, miniMapProjection, simulatedChains, selection, size.width, size.height, rightInsetPx]);

  const showMiniMap = mapMode === '2d' && !isMobile && !isTablet && zoomVal >= 2.2;

  // Fix Bug #4: Paint mini-map instantaneously on mount as soon as zoom crosses 2.2x
  useEffect(() => {
    if (showMiniMap) {
      drawMiniMap();
    }
  }, [showMiniMap, drawMiniMap]);

  // Main Dual-Projection 3-Tier Canvas Draw Loop
  useEffect(() => {
    const drawFrame = (timestamp: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // 1. Advance fly-to animation or pan/rotation inertia
      let animatingCamera = false;
      if (mapMode === '3d') {
        const fly = fly3dRef.current;
        if (fly) {
          const rawT = Math.min(1, (timestamp - fly.startTime) / fly.durationMs);
          const ease = 1 - Math.pow(1 - rawT, 4);
          let dLon = fly.end.lon - fly.start.lon;
          if (dLon > 180) dLon -= 360;
          if (dLon < -180) dLon += 360;
          globeRef.current = {
            lon: normalizeLon(fly.start.lon + dLon * ease),
            lat: clampGlobeLat(fly.start.lat + (fly.end.lat - fly.start.lat) * ease),
            zoom: clampGlobeZoom(fly.start.zoom + (fly.end.zoom - fly.start.zoom) * ease),
          };
          maybeLoad50mLand(globeRef.current.zoom);
          if (rawT < 1) {
            animatingCamera = true;
          } else {
            fly3dRef.current = null;
            syncHudScale();
          }
        } else if (
          !prefersReducedMotion &&
          !isInteractingRef.current &&
          (Math.abs(velocityRef.current.vx) > 0.04 || Math.abs(velocityRef.current.vy) > 0.04)
        ) {
          globeRef.current = {
            lon: normalizeLon(globeRef.current.lon + velocityRef.current.vx),
            lat: clampGlobeLat(globeRef.current.lat + velocityRef.current.vy),
            zoom: globeRef.current.zoom,
          };
          velocityRef.current.vx *= 0.9;
          velocityRef.current.vy *= 0.9;
          animatingCamera = true;
        } else {
          if (velocityRef.current.vx !== 0 || velocityRef.current.vy !== 0) {
            velocityRef.current.vx = 0;
            velocityRef.current.vy = 0;
            syncHudScale();
          }
          if (globeSpin && !prefersReducedMotion && !isInteractingRef.current) {
            globeRef.current = {
              ...globeRef.current,
              lon: normalizeLon(globeRef.current.lon + 0.08),
            };
            animatingCamera = true;
          }
        }
        if (globeCtrRef.current) {
          globeCtrRef.current.textContent = formatCoordinates([
            globeRef.current.lon,
            globeRef.current.lat,
          ]);
        }
      } else {
        const fly = fly2dRef.current;
        if (fly) {
          const rawT = Math.min(1, (timestamp - fly.startTime) / fly.durationMs);
          const ease = 1 - Math.pow(1 - rawT, 4);
          transformRef.current = clampTransform(
            {
              k: fly.start.k + (fly.end.k - fly.start.k) * ease,
              tx: fly.start.tx + (fly.end.tx - fly.start.tx) * ease,
              ty: fly.start.ty + (fly.end.ty - fly.start.ty) * ease,
            },
            size.width,
            size.height
          );
          maybeLoad50mLand(transformRef.current.k);
          if (rawT < 1) {
            animatingCamera = true;
          } else {
            fly2dRef.current = null;
            syncHudScale();
          }
        } else if (
          !prefersReducedMotion &&
          !isInteractingRef.current &&
          (Math.abs(velocityRef.current.vx) > 0.15 || Math.abs(velocityRef.current.vy) > 0.15)
        ) {
          transformRef.current = clampTransform(
            {
              k: transformRef.current.k,
              tx: transformRef.current.tx + velocityRef.current.vx,
              ty: transformRef.current.ty + velocityRef.current.vy,
            },
            size.width,
            size.height
          );
          velocityRef.current.vx *= 0.9;
          velocityRef.current.vy *= 0.9;
          animatingCamera = true;
        } else {
          if (velocityRef.current.vx !== 0 || velocityRef.current.vy !== 0) {
            velocityRef.current.vx = 0;
            velocityRef.current.vy = 0;
            syncHudScale();
          }
        }
      }

      const targetW = Math.round(size.width * dpr);
      const targetH = Math.round(size.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const is3D = mapMode === '3d';
      const activeProj = is3D
        ? createOrthographicProjection(size.width, size.height, globeRef.current, rightInsetPx)
        : flatProjection;
      const activeTransform: CameraTransform = is3D ? INITIAL_TRANSFORM : transformRef.current;
      const globeCenter: [number, number] | null = is3D
        ? [globeRef.current.lon, globeRef.current.lat]
        : null;
      const activeZoom = is3D ? globeRef.current.zoom : transformRef.current.k;
      const stride = isMobile && isInteractingRef.current ? 2 : 1;
      const use50m = activeZoom >= 2.0 && land50mGeo !== null;

      const selectedCableId = selection?.type === 'cable' ? selection.id : null;
      const selectedStationId = selection?.type === 'station' ? selection.id : null;

      // === TIER 0: GEOGRAPHY OFFSCREEN CACHE ===
      const geoKey = is3D
        ? [
            '3d',
            targetW,
            targetH,
            rightInsetPx,
            globeRef.current.lon.toFixed(3),
            globeRef.current.lat.toFixed(3),
            globeRef.current.zoom.toFixed(4),
            use50m ? '50m' : '110m',
            layers.graticule ? 1 : 0,
            layers.tectonics ? 1 : 0,
            layers.terminator ? terminatorBucket : 0,
          ].join('|')
        : [
            '2d',
            targetW,
            targetH,
            activeTransform.k.toFixed(4),
            activeTransform.tx.toFixed(2),
            activeTransform.ty.toFixed(2),
            centerLon,
            use50m ? '50m' : '110m',
            layers.graticule ? 1 : 0,
            layers.tectonics ? 1 : 0,
            layers.terminator ? terminatorBucket : 0,
          ].join('|');

      let geoRebuilt = false;
      if (geoCacheKeyRef.current !== geoKey) {
        geoCacheKeyRef.current = geoKey;
        geoRebuilt = true;

        if (!geoCanvasRef.current) geoCanvasRef.current = document.createElement('canvas');
        const geoC = geoCanvasRef.current;
        if (geoC.width !== targetW || geoC.height !== targetH) {
          geoC.width = targetW;
          geoC.height = targetH;
        }
        const gctx = geoC.getContext('2d');
        if (gctx) {
          gctx.save();
          gctx.setTransform(dpr, 0, 0, dpr, 0, 0);

          // Void / Ocean floor
          gctx.fillStyle = '#09090B';
          gctx.fillRect(0, 0, size.width, size.height);

          gctx.save();
          if (!is3D) {
            gctx.translate(activeTransform.tx, activeTransform.ty);
            gctx.scale(activeTransform.k, activeTransform.k);
          }

          const pathGen = geoPath(activeProj, gctx);
          const invK = is3D ? 1 : 1 / activeTransform.k;

          // Sphere surface + planetary limb (+ 30° orbital calibration ticks in 3D)
          gctx.beginPath();
          pathGen({ type: 'Sphere' });
          if (is3D) {
            gctx.fillStyle = '#0C0C10';
            gctx.fill();
            gctx.strokeStyle = '#262632';
            gctx.lineWidth = 1.25;
            gctx.stroke();

            const [cx3d, cy3d] = activeProj.translate();
            const r3d = activeProj.scale();
            gctx.beginPath();
            for (let deg = 0; deg < 360; deg += 30) {
              const rad = (deg * Math.PI) / 180;
              const inner = r3d + 1;
              const outer = r3d + (deg % 90 === 0 ? 6 : 3);
              gctx.moveTo(cx3d + Math.cos(rad) * inner, cy3d + Math.sin(rad) * inner);
              gctx.lineTo(cx3d + Math.cos(rad) * outer, cy3d + Math.sin(rad) * outer);
            }
            gctx.strokeStyle = '#262632';
            gctx.lineWidth = 1;
            gctx.stroke();
          } else {
            gctx.strokeStyle = '#18181F';
            gctx.lineWidth = invK;
            gctx.stroke();
          }

          // 15° Graticule
          if (layers.graticule) {
            gctx.beginPath();
            pathGen(GRATICULE_15);
            gctx.strokeStyle = is3D ? '#15151C' : '#131318';
            gctx.lineWidth = invK;
            gctx.stroke();
          }

          // Landmasses (110m -> 50m LOD)
          const activeLand = use50m && land50mGeo ? land50mGeo : LAND_110M_GEO;
          gctx.beginPath();
          pathGen(activeLand);
          gctx.fillStyle = '#111114';
          gctx.fill();
          gctx.strokeStyle = '#222228';
          gctx.lineWidth = invK;
          gctx.stroke();

          // Real-Time Solar Terminator
          if (layers.terminator) {
            gctx.save();
            gctx.beginPath();
            pathGen({ type: 'Sphere' });
            gctx.clip();

            gctx.beginPath();
            pathGen(nightHemisphereGeo);
            gctx.fillStyle = 'rgba(4, 4, 7, 0.34)';
            gctx.fill();
            gctx.strokeStyle = '#1D1D27';
            gctx.lineWidth = invK;
            gctx.stroke();
            gctx.restore();
          }

          gctx.restore();

          // Tectonic Ridges & Trenches
          if (layers.tectonics) {
            gctx.save();
            gctx.strokeStyle = '#1B1B26';
            gctx.lineWidth = 1;
            gctx.setLineDash([3, 4]);
            for (const entry of TECTONIC_CHAINS) {
              const sc = projectChainsToScreen(
                activeProj,
                activeTransform,
                entry.chains,
                size.width,
                stride,
                globeCenter
              );
              drawPolylineChains(gctx, sc);
              gctx.stroke();
              if (activeZoom >= 2.0 && sc[0]) {
                const midPt = sc[0][Math.floor(sc[0].length / 2)];
                if (
                  midPt &&
                  midPt[0] > 20 &&
                  midPt[0] < size.width - 100 &&
                  midPt[1] > 20 &&
                  midPt[1] < size.height - 20
                ) {
                  gctx.font = '400 8.5px "JetBrains Mono Variable", "JetBrains Mono", monospace';
                  gctx.fillStyle = '#343442';
                  gctx.fillText(entry.feature.name, midPt[0] + 6, midPt[1]);
                }
              }
            }
            gctx.setLineDash([]);
            gctx.restore();
          }

          gctx.restore();
        }

        // Update cached station & fault projected coordinates
        const nextStations: ProjectedStationNode[] = [];
        for (const station of LANDING_STATIONS) {
          if (globeCenter && !isPointVisibleOnGlobe(station.coordinates, globeCenter)) {
            continue;
          }
          const pt = projectToScreen(activeProj, activeTransform, station.coordinates);
          if (!pt) continue;
          if (pt[0] < -20 || pt[0] > size.width + 20 || pt[1] < -20 || pt[1] > size.height + 20) {
            continue;
          }
          nextStations.push({
            stationId: station.id,
            x: pt[0],
            y: pt[1],
            isExchangeHub: station.isExchangeHub,
          });
        }
        projectedStationsRef.current = nextStations;

        const nextFaults: ProjectedFaultNode[] = [];
        for (const flt of ACTIVE_FAULTS) {
          if (globeCenter && !isPointVisibleOnGlobe(flt.coordinates, globeCenter)) {
            continue;
          }
          const pt = projectToScreen(activeProj, activeTransform, flt.coordinates);
          if (!pt) continue;
          if (pt[0] < -20 || pt[0] > size.width + 20 || pt[1] < -20 || pt[1] > size.height + 20) {
            continue;
          }
          nextFaults.push({ faultId: flt.id, x: pt[0], y: pt[1] });
        }
        projectedFaultsRef.current = nextFaults;
      }

      // === TIER 1: INACTIVE CABLE NETWORK CACHE ===
      const networkKey = [
        geoKey,
        stride,
        atlasFilter,
        visualLens,
        ownerFilter,
        timelineYear ?? 'all',
        selectedStationId ?? '',
        simulatedPath
          ? `${simulatedPath.originId}:${simulatedPath.destinationId}:${simulatedPath.totalDistanceKm}:${simulatedPath.highlightedCableIds.join(',')}`
          : '',
      ].join('||');

      if (geoRebuilt || networkCacheKeyRef.current !== networkKey) {
        networkCacheKeyRef.current = networkKey;
        if (!networkCanvasRef.current) networkCanvasRef.current = document.createElement('canvas');
        const netC = networkCanvasRef.current;
        if (netC.width !== targetW || netC.height !== targetH) {
          netC.width = targetW;
          netC.height = targetH;
        }
        const nctx = netC.getContext('2d');
        if (nctx) {
          nctx.save();
          nctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          if (geoCanvasRef.current) {
            nctx.drawImage(geoCanvasRef.current, 0, 0, size.width, size.height);
          }

          const selectedStation = selectedStationId ? STATION_BY_ID.get(selectedStationId) : null;
          const stationConnectedSet = new Set(selectedStation?.connectedCableIds ?? []);
          const simulatedCableSet = new Set(simulatedPath?.highlightedCableIds ?? []);

          const nextProjectedCables: ProjectedCableGeometry[] = [];
          const screenMap = new Map<string, [number, number][][]>();

          nctx.lineCap = 'round';
          nctx.lineJoin = 'round';

          for (const cable of visibleCables) {
            const rawChains = CABLE_CHAINS.get(cable.id);
            if (!rawChains) continue;
            const screenChains = projectChainsToScreen(
              activeProj,
              activeTransform,
              rawChains,
              size.width,
              stride,
              globeCenter
            );
            screenMap.set(cable.id, screenChains);
            nextProjectedCables.push(buildProjectedCableGeometry(cable.id, screenChains));

            if (screenChains.length === 0) continue;

            const isFutureInTimeline = timelineYear !== null && cable.rfsYear > timelineYear;
            const isNewInTimeline = timelineYear !== null && cable.rfsYear === timelineYear;
            const ownerMatches = matchesOwnerFilter(cable, ownerFilter);

            drawPolylineChains(nctx, screenChains);
            if (isFutureInTimeline || !ownerMatches) {
              nctx.strokeStyle = 'rgba(88, 88, 102, 0.14)';
              nctx.lineWidth = 1;
              if (isFutureInTimeline) nctx.setLineDash([2, 4]);
            } else if (isNewInTimeline) {
              nctx.strokeStyle = '#FF5500';
              nctx.lineWidth = 2.0;
            } else if (stationConnectedSet.has(cable.id)) {
              nctx.strokeStyle = 'rgba(255, 85, 0, 0.72)';
              nctx.lineWidth = 1.85;
            } else if (simulatedCableSet.has(cable.id)) {
              nctx.strokeStyle = 'rgba(255, 85, 0, 0.25)';
              nctx.lineWidth = 1.4;
            } else if (visualLens === 'capacity') {
              const cap = cable.designCapacityTbps;
              nctx.lineWidth = Number(
                Math.min(3.4, Math.max(1.0, 0.8 + Math.log10(Math.max(cap, 10) / 10) * 1.55)).toFixed(2)
              );
              if (cap >= 250) nctx.strokeStyle = '#FF5500';
              else if (cap >= 150) nctx.strokeStyle = '#B85124';
              else if (cap >= 60) nctx.strokeStyle = '#684336';
              else nctx.strokeStyle = '#343444';
            } else if (visualLens === 'vintage') {
              nctx.lineWidth = cable.rfsYear >= 2023 ? 1.8 : 1.35;
              if (cable.rfsYear >= 2023) nctx.strokeStyle = '#FF5500';
              else if (cable.rfsYear >= 2020) nctx.strokeStyle = '#8A8A9E';
              else nctx.strokeStyle = '#3F4858';
            } else if (ownerFilter !== 'ALL') {
              nctx.strokeStyle = '#C25520';
              nctx.lineWidth = 1.75;
            } else if (cable.status === 'FAULT') {
              nctx.strokeStyle = 'rgba(239, 68, 68, 0.65)';
              nctx.lineWidth = 1.5;
            } else if (cable.status === 'DEGRADED') {
              nctx.strokeStyle = 'rgba(234, 179, 8, 0.45)';
              nctx.lineWidth = 1.35;
            } else if (cable.status === 'PLANNED') {
              nctx.strokeStyle = 'rgba(99, 102, 241, 0.48)';
              nctx.lineWidth = 1.25;
              nctx.setLineDash([4, 4]);
            } else {
              nctx.strokeStyle = '#2D2D38';
              nctx.lineWidth = 1.25;
            }
            nctx.stroke();
            nctx.setLineDash([]);
          }

          projectedCablesRef.current = nextProjectedCables;
          cableScreenChainsMapRef.current = screenMap;
          nctx.restore();
        }
      }

      // === TIER 2: 60FPS DYNAMIC INSTRUMENT OVERLAY ===
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (networkCanvasRef.current) {
        ctx.drawImage(networkCanvasRef.current, 0, 0, size.width, size.height);
      } else {
        ctx.fillStyle = '#09090B';
        ctx.fillRect(0, 0, size.width, size.height);
      }

      // Desktop Cursor Crosshair
      if (!isMobile && layers.crosshair && pointerScreenRef.current && !dragStateRef.current.active) {
        const { x: cx, y: cy } = pointerScreenRef.current;
        ctx.strokeStyle = 'rgba(242, 242, 245, 0.045)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(cx) + 0.5, 0);
        ctx.lineTo(Math.round(cx) + 0.5, size.height);
        ctx.moveTo(0, Math.round(cy) + 0.5);
        ctx.lineTo(size.width, Math.round(cy) + 0.5);
        ctx.stroke();
      }

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Chokepoint Hazard Circle Overlay
      if (chokepointCircleGeo && activeChokepointId) {
        const cp = CHOKEPOINT_BY_ID.get(activeChokepointId);
        ctx.save();
        if (!is3D) {
          ctx.translate(activeTransform.tx, activeTransform.ty);
          ctx.scale(activeTransform.k, activeTransform.k);
        }
        const cpPath = geoPath(activeProj, ctx);
        const invK = is3D ? 1 : 1 / activeTransform.k;
        ctx.beginPath();
        cpPath({ type: 'Sphere' });
        ctx.clip();
        ctx.beginPath();
        cpPath(chokepointCircleGeo);
        ctx.fillStyle = 'rgba(239, 68, 68, 0.10)';
        ctx.fill();
        ctx.strokeStyle = '#EF4444';
        ctx.lineWidth = 1.25 * invK;
        ctx.setLineDash([4 * invK, 3 * invK]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        if (cp && (!globeCenter || isPointVisibleOnGlobe(cp.coordinates, globeCenter))) {
          const cpPt = projectToScreen(activeProj, activeTransform, cp.coordinates);
          if (cpPt) {
            const tag = `OUTAGE ZONE // ${cp.shortName}`;
            ctx.font = '500 9.5px "JetBrains Mono Variable", "JetBrains Mono", monospace';
            const tw = ctx.measureText(tag).width;
            const bx = Math.min(size.width - rightInsetPx - tw - 16, Math.max(8, cpPt[0] - tw * 0.5));
            const by = Math.max(12, cpPt[1] - 26);
            ctx.fillStyle = '#111114';
            ctx.fillRect(bx, by, tw + 10, 18);
            ctx.strokeStyle = '#EF4444';
            ctx.lineWidth = 1;
            ctx.strokeRect(bx + 0.5, by + 0.5, tw + 9, 17);
            ctx.fillStyle = '#EF4444';
            ctx.textBaseline = 'middle';
            ctx.fillText(tag, bx + 5, by + 9);
          }
        }
      }

      // Hovered Cable (canvas pointer hover OR SystemDirectory row hover)
      const activeHoverCableId = externalHoveredCableId ?? hoveredCableRef.current;
      if (
        activeHoverCableId &&
        activeHoverCableId !== selectedCableId &&
        activeHoverCableId !== compareCableId
      ) {
        const hoverChains =
          cableScreenChainsMapRef.current.get(activeHoverCableId) ??
          projectChainsToScreen(
            activeProj,
            activeTransform,
            CABLE_CHAINS.get(activeHoverCableId) ?? [],
            size.width,
            stride,
            globeCenter
          );
        if (hoverChains.length > 0) {
          drawPolylineChains(ctx, hoverChains);
          ctx.strokeStyle = externalHoveredCableId ? '#FF7733' : '#6E6E80';
          ctx.lineWidth = externalHoveredCableId ? 2.1 : 1.9;
          ctx.stroke();
        }
      }

      // Comparison Cable B (#F2F2F5 crisp 2px — ALWAYS projected even if filtered out)
      if (compareCableId) {
        const rawCmp = CABLE_CHAINS.get(compareCableId);
        if (rawCmp) {
          const cmpChains = projectChainsToScreen(
            activeProj,
            activeTransform,
            rawCmp,
            size.width,
            stride,
            globeCenter
          );
          if (cmpChains.length > 0) {
            drawPolylineChains(ctx, cmpChains);
            ctx.strokeStyle = '#F2F2F5';
            ctx.lineWidth = 2.0;
            ctx.stroke();
          }
        }
      }

      // Simulated Optical Path + Geodesic Reference + Failover Comparison + Zero-Re-Render PING TRACE
      if (simulatedPath) {
        const gcScreen = projectChainsToScreen(
          activeProj,
          activeTransform,
          greatCircleChains,
          size.width,
          1,
          globeCenter
        );
        if (gcScreen.length > 0) {
          drawPolylineChains(ctx, gcScreen);
          ctx.strokeStyle = '#383846';
          ctx.lineWidth = 1.1;
          ctx.setLineDash([3, 5]);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        if (diverseTertiaryChains.length > 0) {
          const tertScreen = projectChainsToScreen(
            activeProj,
            activeTransform,
            diverseTertiaryChains,
            size.width,
            stride,
            globeCenter
          );
          if (tertScreen.length > 0) {
            drawPolylineChains(ctx, tertScreen);
            ctx.strokeStyle = 'rgba(148, 148, 163, 0.45)';
            ctx.lineWidth = 1.25;
            ctx.setLineDash([2, 4]);
            ctx.stroke();
            ctx.setLineDash([]);
          }
        }

        if (diverseBackupChains.length > 0) {
          const bkpScreen = projectChainsToScreen(
            activeProj,
            activeTransform,
            diverseBackupChains,
            size.width,
            stride,
            globeCenter
          );
          if (bkpScreen.length > 0) {
            drawPolylineChains(ctx, bkpScreen);
            ctx.strokeStyle = 'rgba(242, 242, 245, 0.72)';
            ctx.lineWidth = 1.6;
            ctx.setLineDash([6, 4]);
            ctx.stroke();
            ctx.setLineDash([]);
          }
        }

        if (failoverBaselinePath && failoverChains.length > 0) {
          const failScreen = projectChainsToScreen(
            activeProj,
            activeTransform,
            failoverChains,
            size.width,
            stride,
            globeCenter
          );
          drawPolylineChains(ctx, failScreen);
          ctx.strokeStyle = 'rgba(239, 68, 68, 0.72)';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([5, 5]);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        if (simulatedChains.length > 0) {
          const simScreen = projectChainsToScreen(
            activeProj,
            activeTransform,
            simulatedChains,
            size.width,
            stride,
            globeCenter
          );
          drawPolylineChains(ctx, simScreen);
          ctx.strokeStyle = '#FF5500';
          ctx.lineWidth = 2.5;
          ctx.stroke();

          if (!prefersReducedMotion && !pingRun) {
            const dashOffset = -((timestamp * 0.045) % 36);
            ctx.strokeStyle = '#FFB088';
            ctx.lineWidth = 2.0;
            ctx.setLineDash([10, 26]);
            ctx.lineDashOffset = dashOffset;
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.lineDashOffset = 0;
          }
        }

        // Imperative PING TRACE Photon Race computed directly from `timestamp` (0 React re-renders!)
        if (pingRun && !prefersReducedMotion) {
          const frac = Math.min(1, Math.max(0, (timestamp - pingRun.startTimeMs) / pingRun.animDurationMs));
          const elapsedMs = frac * pingRun.totalRttMs;

          const fiberFrac = Math.min(1, elapsedMs / Math.max(simulatedPath.operationalRttMs, 1));
          const fiberPos = fiberFrac <= 0.5 ? fiberFrac * 2 : (1 - fiberFrac) * 2;
          const fiberGeo = interpolateAlongRoute(simulatedPath.routeWaypoints, fiberPos);
          if (fiberGeo && (!globeCenter || isPointVisibleOnGlobe(fiberGeo, globeCenter))) {
            const fp = projectToScreen(activeProj, activeTransform, fiberGeo);
            if (fp) {
              ctx.strokeStyle = '#FF5500';
              ctx.lineWidth = 1.5;
              ctx.strokeRect(fp[0] - 6, fp[1] - 6, 12, 12);
              ctx.fillStyle = '#F2F2F5';
              ctx.fillRect(fp[0] - 2.5, fp[1] - 2.5, 5, 5);
            }
          }

          const vacFrac = Math.min(1, elapsedMs / Math.max(simulatedPath.vacuumRttMs, 1));
          const vacPos = vacFrac <= 0.5 ? vacFrac * 2 : (1 - vacFrac) * 2;
          const vacGeo = interpolateAlongRoute([simulatedPath.greatCircleWaypoints], vacPos);
          if (vacGeo && (!globeCenter || isPointVisibleOnGlobe(vacGeo, globeCenter))) {
            const vp = projectToScreen(activeProj, activeTransform, vacGeo);
            if (vp) {
              ctx.fillStyle = '#09090B';
              ctx.fillRect(vp[0] - 3.5, vp[1] - 3.5, 7, 7);
              ctx.strokeStyle = '#9494A3';
              ctx.lineWidth = 1.5;
              ctx.strokeRect(vp[0] - 3.5, vp[1] - 3.5, 7, 7);
            }
          }
        }
      }

      // Selected Cable (#FF5500 + directional pulse + high-zoom EDFA ticks)
      if (selectedCableId) {
        const rawSel = CABLE_CHAINS.get(selectedCableId);
        const selChains =
          cableScreenChainsMapRef.current.get(selectedCableId) ??
          (rawSel
            ? projectChainsToScreen(activeProj, activeTransform, rawSel, size.width, stride, globeCenter)
            : []);
        if (selChains.length > 0) {
          drawPolylineChains(ctx, selChains);
          ctx.strokeStyle = '#FF5500';
          ctx.lineWidth = 2.5;
          ctx.stroke();

          if (activeZoom >= 3.0) {
            drawRepeaterTicks(ctx, selChains, 22);
          }

          if (!prefersReducedMotion) {
            const dashOffset = -((timestamp * 0.04) % 34);
            ctx.strokeStyle = '#FFB088';
            ctx.lineWidth = 1.75;
            ctx.setLineDash([8, 26]);
            ctx.lineDashOffset = dashOffset;
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.lineDashOffset = 0;
          }
        }
      }

      // Geodesic Measure Ruler Overlay (Works in BOTH 2D & 3D Modes)
      if (measureActive) {
        if (measurement) {
          const arcScreen = projectChainsToScreen(
            activeProj,
            activeTransform,
            [measurement.arcPoints],
            size.width,
            1,
            globeCenter
          );
          if (arcScreen.length > 0) {
            drawPolylineChains(ctx, arcScreen);
            ctx.strokeStyle = '#FF5500';
            ctx.lineWidth = 1.75;
            ctx.setLineDash([6, 4]);
            ctx.stroke();
            ctx.setLineDash([]);
          }

          // 1,000 km intermediate ticks
          ctx.fillStyle = '#F2F2F5';
          for (const tk of measurement.tickPoints) {
            if (globeCenter && !isPointVisibleOnGlobe(tk, globeCenter)) continue;
            const tp = projectToScreen(activeProj, activeTransform, tk);
            if (tp) ctx.fillRect(tp[0] - 1.5, tp[1] - 1.5, 3, 3);
          }
        }

        const drawPin = (coord: [number, number] | null, label: string) => {
          if (!coord || (globeCenter && !isPointVisibleOnGlobe(coord, globeCenter))) return;
          const sp = projectToScreen(activeProj, activeTransform, coord);
          if (!sp) return;
          ctx.fillStyle = '#09090B';
          ctx.fillRect(sp[0] - 5, sp[1] - 5, 10, 10);
          ctx.strokeStyle = '#FF5500';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(sp[0] - 5, sp[1] - 5, 10, 10);
          ctx.font = '600 9px "JetBrains Mono Variable", "JetBrains Mono", monospace';
          ctx.fillStyle = '#F2F2F5';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, sp[0] + 9, sp[1]);
        };
        drawPin(measurePoints.a, 'PT-A');
        drawPin(measurePoints.b, 'PT-B');
      }

      // Offshore Branching Unit (BU) Hollow Diamond Markers
      for (const bu of ALL_BRANCHING_UNITS) {
        if (globeCenter && !isPointVisibleOnGlobe(bu.coords, globeCenter)) continue;
        const pt = projectToScreen(activeProj, activeTransform, bu.coords);
        if (!pt) continue;
        const [bx, by] = pt;
        if (bx < -10 || bx > size.width + 10 || by < -10 || by > size.height + 10) continue;
        const activeBu =
          bu.cableId === selectedCableId ||
          bu.cableId === compareCableId ||
          Boolean(simulatedPath?.highlightedCableIds.includes(bu.cableId));

        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = '#09090B';
        ctx.fillRect(-2.5, -2.5, 5, 5);
        ctx.strokeStyle = activeBu ? '#FF5500' : '#585866';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(-2.5, -2.5, 5, 5);
        ctx.restore();
      }

      // Landing Station Nodes & Decluttered Labels
      const selectedCable = selectedCableId ? CABLE_BY_ID.get(selectedCableId) : null;
      const activeCableStations = new Set(
        selectedCable ? getCableAllStationIds(selectedCable) : []
      );
      const simStationSet = new Set(simulatedPath?.transitStationIds ?? []);
      const simEndpointSet = new Set(
        simulatedPath ? [simulatedPath.originId, simulatedPath.destinationId] : []
      );

      const labelCandidates: Array<{
        text: string;
        x: number;
        y: number;
        priority: number;
        active: boolean;
      }> = [];

      for (const node of projectedStationsRef.current) {
        const station = STATION_BY_ID.get(node.stationId);
        if (!station) continue;
        const { x: sx, y: sy } = node;

        const isSelectedSt = station.id === selectedStationId;
        const isHoveredSt = station.id === hoveredStationRef.current;
        const isOnSelectedCable = activeCableStations.has(station.id);
        const isSimEndpoint = simEndpointSet.has(station.id);
        const isSimTransit = simStationSet.has(station.id);
        const isHighlighted =
          isSelectedSt || isHoveredSt || isOnSelectedCable || isSimEndpoint || isSimTransit;

        if (isSimEndpoint || isSelectedSt) {
          ctx.strokeStyle = '#FF5500';
          ctx.lineWidth = 1;
          ctx.strokeRect(sx - 5.5, sy - 5.5, 11, 11);
          ctx.fillStyle = '#FF5500';
          ctx.fillRect(sx - 2.5, sy - 2.5, 5, 5);
        } else if (isHighlighted) {
          ctx.fillStyle = '#FF5500';
          ctx.fillRect(sx - 2, sy - 2, 4, 4);
        } else if (station.isExchangeHub) {
          ctx.fillStyle = '#09090B';
          ctx.fillRect(sx - 2.5, sy - 2.5, 5, 5);
          ctx.strokeStyle = '#9494A3';
          ctx.lineWidth = 1;
          ctx.strokeRect(sx - 2.5, sy - 2.5, 5, 5);
        } else {
          ctx.fillStyle = '#9494A3';
          ctx.fillRect(sx - 1.5, sy - 1.5, 3, 3);
        }

        if (layers.labels) {
          let priority = 0;
          if (isSelectedSt || isSimEndpoint) priority = 100;
          else if (isHoveredSt || isOnSelectedCable || isSimTransit) priority = 80;
          else if (station.isExchangeHub) priority = 50;
          else if (activeZoom >= 1.8) priority = 20;

          if (priority > 0) {
            labelCandidates.push({
              text: station.city.toUpperCase(),
              x: sx,
              y: sy,
              priority,
              active: isHighlighted,
            });
          }
        }
      }

      if (layers.labels && labelCandidates.length > 0) {
        labelCandidates.sort((a, b) => b.priority - a.priority);
        const placedBoxes: Array<[number, number, number, number]> = [];
        ctx.font = '500 9.5px "JetBrains Mono Variable", "JetBrains Mono", monospace';
        ctx.textBaseline = 'middle';
        const maxLabelRight = size.width - rightInsetPx - 8;

        for (const lbl of labelCandidates) {
          const textW = ctx.measureText(lbl.text).width;
          const lx = lbl.x + 7;
          const ly = lbl.y;
          const box: [number, number, number, number] = [lx - 4, ly - 8, lx + textW + 4, ly + 8];

          if (box[2] > maxLabelRight || box[1] < 8 || box[3] > size.height - 8) continue;

          let collides = false;
          for (const existing of placedBoxes) {
            if (
              box[0] < existing[2] &&
              box[2] > existing[0] &&
              box[1] < existing[3] &&
              box[3] > existing[1]
            ) {
              collides = true;
              break;
            }
          }
          if (collides) continue;

          placedBoxes.push(box);
          ctx.fillStyle = lbl.active ? '#F2F2F5' : '#9494A3';
          ctx.fillText(lbl.text, lx, ly);
        }
      }

      // Persistent Active Fault Diamond Pins
      if (layers.faultPins) {
        for (const fNode of projectedFaultsRef.current) {
          if (focusedFault && fNode.faultId === focusedFault.id) continue;
          const isHoveredFault = hoveredFaultRef.current === fNode.faultId;
          ctx.save();
          ctx.translate(fNode.x, fNode.y);
          ctx.rotate(Math.PI / 4);
          ctx.fillStyle = isHoveredFault ? '#EF4444' : 'rgba(239, 68, 68, 0.28)';
          ctx.fillRect(-3.5, -3.5, 7, 7);
          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = 1.25;
          ctx.strokeRect(-3.5, -3.5, 7, 7);
          ctx.restore();
        }
      }

      // Bathymetry Scrub Live Distance Locator Marker
      if (scrubCoord && scrubDistanceKm !== null && (!globeCenter || isPointVisibleOnGlobe(scrubCoord, globeCenter))) {
        const sp = projectToScreen(activeProj, activeTransform, scrubCoord);
        if (sp) {
          const [sx, sy] = sp;
          ctx.strokeStyle = '#F2F2F5';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(sx - 5, sy - 5, 10, 10);
          ctx.fillStyle = '#FF5500';
          ctx.fillRect(sx - 2.5, sy - 2.5, 5, 5);

          const tag = `${Math.round(scrubDistanceKm).toLocaleString()} KM`;
          ctx.font = '500 9.5px "JetBrains Mono Variable", "JetBrains Mono", monospace';
          const tw = ctx.measureText(tag).width;
          const bx = Math.min(size.width - rightInsetPx - tw - 16, Math.max(8, sx + 10));
          const by = Math.max(10, sy - 18);
          ctx.fillStyle = '#111114';
          ctx.fillRect(bx, by, tw + 10, 17);
          ctx.strokeStyle = '#FF5500';
          ctx.lineWidth = 1;
          ctx.strokeRect(bx + 0.5, by + 0.5, tw + 9, 16);
          ctx.fillStyle = '#F2F2F5';
          ctx.textBaseline = 'middle';
          ctx.fillText(tag, bx + 5, by + 8.5);
        }
      }

      // Focused Coordinate Reticle (Command Palette direct coordinate fly-to)
      if (focusedCoord && (!globeCenter || isPointVisibleOnGlobe(focusedCoord, globeCenter))) {
        const cp = projectToScreen(activeProj, activeTransform, focusedCoord);
        if (cp) {
          const [cx, cy] = cp;
          ctx.strokeStyle = '#FF5500';
          ctx.lineWidth = 1.25;
          ctx.strokeRect(cx - 7, cy - 7, 14, 14);
          ctx.beginPath();
          ctx.moveTo(cx - 14, cy);
          ctx.lineTo(cx - 7, cy);
          ctx.moveTo(cx + 7, cy);
          ctx.lineTo(cx + 14, cy);
          ctx.moveTo(cx, cy - 14);
          ctx.lineTo(cx, cy - 7);
          ctx.moveTo(cx, cy + 7);
          ctx.lineTo(cx, cy + 14);
          ctx.stroke();
          ctx.fillStyle = '#F2F2F5';
          ctx.fillRect(cx - 2, cy - 2, 4, 4);

          const tag = `WGS84 // ${formatCoordinates(focusedCoord)}`;
          ctx.font = '500 9.5px "JetBrains Mono Variable", "JetBrains Mono", monospace';
          const tw = ctx.measureText(tag).width;
          const bx = Math.min(size.width - rightInsetPx - tw - 18, Math.max(10, cx + 14));
          const by = Math.max(14, cy - 20);
          ctx.fillStyle = '#111114';
          ctx.fillRect(bx, by, tw + 12, 19);
          ctx.strokeStyle = '#FF5500';
          ctx.lineWidth = 1;
          ctx.strokeRect(bx + 0.5, by + 0.5, tw + 11, 18);
          ctx.fillStyle = '#F2F2F5';
          ctx.textBaseline = 'middle';
          ctx.fillText(tag, bx + 6, by + 9.5);
        }
      }

      // Focused Fault Pulsing Reticle (#EF4444)
      if (focusedFault && (!globeCenter || isPointVisibleOnGlobe(focusedFault.coordinates, globeCenter))) {
        const fp = projectToScreen(activeProj, activeTransform, focusedFault.coordinates);
        if (fp) {
          const [fx, fy] = fp;
          const phase = prefersReducedMotion ? 0.35 : (timestamp % 1400) / 1400;
          const ringR = 8 + phase * 20;
          const ringAlpha = prefersReducedMotion ? 0.7 : (1 - phase) * 0.85;

          ctx.beginPath();
          ctx.arc(fx, fy, ringR, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(239, 68, 68, ${ringAlpha.toFixed(3)})`;
          ctx.lineWidth = 1.25;
          ctx.stroke();

          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(fx - 12, fy);
          ctx.lineTo(fx - 4, fy);
          ctx.moveTo(fx + 4, fy);
          ctx.lineTo(fx + 12, fy);
          ctx.moveTo(fx, fy - 12);
          ctx.lineTo(fx, fy - 4);
          ctx.moveTo(fx, fy + 4);
          ctx.lineTo(fx, fy + 12);
          ctx.stroke();

          ctx.fillStyle = '#EF4444';
          ctx.fillRect(fx - 2, fy - 2, 4, 4);

          const tag = `${focusedFault.cableName.toUpperCase()} // ${focusedFault.cause}`;
          ctx.font = '500 10px "JetBrains Mono Variable", "JetBrains Mono", monospace';
          const tw = ctx.measureText(tag).width;
          const bx = Math.min(size.width - rightInsetPx - tw - 20, Math.max(10, fx + 14));
          const by = Math.max(14, fy - 22);
          ctx.fillStyle = '#111114';
          ctx.fillRect(bx, by, tw + 12, 20);
          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = 1;
          ctx.strokeRect(bx + 0.5, by + 0.5, tw + 11, 19);
          ctx.fillStyle = '#F2F2F5';
          ctx.textBaseline = 'middle';
          ctx.fillText(tag, bx + 6, by + 10);
        }
      }

      ctx.restore();

      if (showMiniMap) {
        drawMiniMap();
      }

      if (animatingCamera || hasAnimatedOverlay) {
        rafIdRef.current = requestAnimationFrame((nextTs) => {
          rafIdRef.current = null;
          renderFrameRef.current(nextTs);
        });
      }
    };

    renderFrameRef.current = drawFrame;
    requestDraw();

    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [
    mapMode,
    size.width,
    size.height,
    dpr,
    flatProjection,
    centerLon,
    visibleCables,
    visualLens,
    ownerFilter,
    globeSpin,
    timelineYear,
    selection,
    compareCableId,
    externalHoveredCableId,
    measureActive,
    measurePoints,
    measurement,
    simulatedPath,
    simulatedChains,
    diverseBackupChains,
    diverseTertiaryChains,
    failoverBaselinePath,
    failoverChains,
    greatCircleChains,
    chokepointCircleGeo,
    activeChokepointId,
    pingRun,
    focusedFault,
    focusedCoord,
    land50mGeo,
    nightHemisphereGeo,
    terminatorBucket,
    layers,
    scrubCoord,
    scrubDistanceKm,
    rightInsetPx,
    showMiniMap,
    isMobile,
    isTablet,
    prefersReducedMotion,
    hasAnimatedOverlay,
    maybeLoad50mLand,
    syncHudScale,
    drawMiniMap,
    requestDraw,
  ]);

  // Execute each cameraRequest strictly once (handles BOTH 2D and 3D spherical fly-to!)
  useEffect(() => {
    if (!cameraRequest || cameraRequest.id === lastHandledCameraReqIdRef.current) {
      return;
    }
    lastHandledCameraReqIdRef.current = cameraRequest.id;
    velocityRef.current = { vx: 0, vy: 0 };

    if (mapMode === '3d') {
      let target: GlobeState = { ...INITIAL_GLOBE };
      if (cameraRequest.kind === 'point' && cameraRequest.lonLat) {
        target = {
          lon: normalizeLon(cameraRequest.lonLat[0]),
          lat: clampGlobeLat(cameraRequest.lonLat[1]),
          zoom: clampGlobeZoom((cameraRequest.zoom ?? 2.4) * 0.65),
        };
      } else if (cameraRequest.kind === 'bounds' && cameraRequest.waypoints) {
        const [lon, lat] = computeGeoCentroid(cameraRequest.waypoints);
        target = { lon, lat, zoom: 1.45 };
      } else if (cameraRequest.kind === 'zoomDelta' && cameraRequest.zoomFactor) {
        target = {
          ...globeRef.current,
          zoom: clampGlobeZoom(globeRef.current.zoom * cameraRequest.zoomFactor),
        };
      }

      if (prefersReducedMotion) {
        globeRef.current = target;
        fly3dRef.current = null;
        maybeLoad50mLand(target.zoom);
        syncHudScale();
        requestDraw();
        return;
      }

      fly3dRef.current = {
        start: { ...globeRef.current },
        end: target,
        startTime: performance.now(),
        durationMs: 360,
      };
      requestDraw();
      return;
    }

    let target: CameraTransform = INITIAL_TRANSFORM;
    if (cameraRequest.kind === 'point' && cameraRequest.lonLat) {
      target = computeFlyToTransform(
        flatProjection,
        cameraRequest.lonLat,
        cameraRequest.zoom ?? 3.6,
        size.width,
        size.height,
        rightInsetPx
      );
    } else if (cameraRequest.kind === 'bounds' && cameraRequest.waypoints) {
      target = computeBoundsTransform(
        flatProjection,
        cameraRequest.waypoints,
        size.width,
        size.height,
        rightInsetPx
      );
    } else if (cameraRequest.kind === 'zoomDelta' && cameraRequest.zoomFactor) {
      target = zoomAtPoint(
        transformRef.current,
        transformRef.current.k * cameraRequest.zoomFactor,
        (size.width - rightInsetPx) * 0.5,
        size.height * 0.5,
        size.width,
        size.height
      );
    } else {
      target = INITIAL_TRANSFORM;
    }

    if (prefersReducedMotion) {
      transformRef.current = target;
      fly2dRef.current = null;
      maybeLoad50mLand(target.k);
      syncHudScale();
      requestDraw();
      return;
    }

    fly2dRef.current = {
      start: { ...transformRef.current },
      end: target,
      startTime: performance.now(),
      durationMs: 320,
    };
    requestDraw();
  }, [
    cameraRequest,
    mapMode,
    flatProjection,
    size.width,
    size.height,
    rightInsetPx,
    prefersReducedMotion,
    maybeLoad50mLand,
    syncHudScale,
    requestDraw,
  ]);

  // Non-passive wheel zoom (works in BOTH 2D and 3D Globe modes)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      fly2dRef.current = null;
      fly3dRef.current = null;
      velocityRef.current = { vx: 0, vy: 0 };
      const factor = Math.exp(-e.deltaY * 0.0018);

      if (mapMode === '3d') {
        globeRef.current = {
          ...globeRef.current,
          zoom: clampGlobeZoom(globeRef.current.zoom * factor),
        };
        maybeLoad50mLand(globeRef.current.zoom);
        syncHudScale();
        requestDraw();
        return;
      }

      const rect = canvas.getBoundingClientRect();
      const focalX = e.clientX - rect.left;
      const focalY = e.clientY - rect.top;
      const next = zoomAtPoint(
        transformRef.current,
        transformRef.current.k * factor,
        focalX,
        focalY,
        size.width,
        size.height
      );
      transformRef.current = next;
      maybeLoad50mLand(next.k);
      syncHudScale();
      requestDraw();
    };

    canvas.addEventListener('wheel', handleWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', handleWheel);
  }, [mapMode, size.width, size.height, maybeLoad50mLand, syncHudScale, requestDraw]);

  const setCanvasCursor = (cursor: 'grab' | 'grabbing' | 'pointer' | 'crosshair') => {
    if (canvasRef.current) {
      canvasRef.current.style.cursor = cursor;
    }
  };

  const panIfOccludedByDesktopDrawer = (clickX: number, clickY: number) => {
    if (isMobile || isTablet) return;
    const desktopDrawerWidth = 420;
    if (clickX <= size.width - desktopDrawerWidth - 24) return;
    const activeProj = getActiveProjection();
    const activeTransform = mapMode === '3d' ? INITIAL_TRANSFORM : transformRef.current;
    const geo = screenToGeo(activeProj, activeTransform, clickX, clickY);
    if (!geo) return;

    if (mapMode === '3d') {
      const target: GlobeState = {
        lon: normalizeLon(geo[0]),
        lat: clampGlobeLat(geo[1]),
        zoom: Math.max(globeRef.current.zoom, 1.35),
      };
      if (prefersReducedMotion) {
        globeRef.current = target;
        syncHudScale();
        requestDraw();
        return;
      }
      fly3dRef.current = {
        start: { ...globeRef.current },
        end: target,
        startTime: performance.now(),
        durationMs: 300,
      };
      requestDraw();
      return;
    }

    const target = computeFlyToTransform(
      flatProjection,
      geo,
      Math.max(transformRef.current.k, 1.5),
      size.width,
      size.height,
      desktopDrawerWidth
    );
    if (prefersReducedMotion) {
      transformRef.current = target;
      syncHudScale();
      requestDraw();
      return;
    }
    fly2dRef.current = {
      start: { ...transformRef.current },
      end: target,
      startTime: performance.now(),
      durationMs: 260,
    };
    requestDraw();
  };

  const handleMeasureClick = (px: number, py: number) => {
    const activeProj = getActiveProjection();
    const activeTransform = mapMode === '3d' ? INITIAL_TRANSFORM : transformRef.current;
    const geo = screenToGeo(activeProj, activeTransform, px, py);
    if (!geo) return;
    setMeasurePoints((prev) => {
      if (!prev.a || prev.b) return { a: geo, b: null };
      return { a: prev.a, b: geo };
    });
  };

  // Mouse handlers (Zero React re-renders on mousemove!)
  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    if (globeSpin) setGlobeSpin(false);
    fly2dRef.current = null;
    fly3dRef.current = null;
    velocityRef.current = { vx: 0, vy: 0 };
    isInteractingRef.current = true;
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      lastMoveTime: performance.now(),
      moved: false,
    };
    setCanvasCursor('grabbing');
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    pointerScreenRef.current = { x: px, y: py };

    // Imperative DOM coordinate update (0 React re-renders!)
    const activeProj = getActiveProjection();
    const activeTransform = mapMode === '3d' ? INITIAL_TRANSFORM : transformRef.current;
    const geo = screenToGeo(activeProj, activeTransform, px, py);
    if (coordsTextRef.current) {
      coordsTextRef.current.textContent = formatCoordinates(geo);
    }

    if (dragStateRef.current.active) {
      const now = performance.now();
      const dx = e.clientX - dragStateRef.current.lastX;
      const dy = e.clientY - dragStateRef.current.lastY;
      const dt = Math.max(now - dragStateRef.current.lastMoveTime, 8);
      dragStateRef.current.lastX = e.clientX;
      dragStateRef.current.lastY = e.clientY;
      dragStateRef.current.lastMoveTime = now;

      if (
        Math.hypot(
          e.clientX - dragStateRef.current.startX,
          e.clientY - dragStateRef.current.startY
        ) > 4
      ) {
        dragStateRef.current.moved = true;
      }

      if (mapMode === '3d') {
        const sens = 0.28 / globeRef.current.zoom;
        const dLon = -dx * sens;
        const dLat = dy * sens;
        globeRef.current = {
          lon: normalizeLon(globeRef.current.lon + dLon),
          lat: clampGlobeLat(globeRef.current.lat + dLat),
          zoom: globeRef.current.zoom,
        };
        velocityRef.current = {
          vx: Math.max(-4, Math.min(4, (dLon / dt) * 16)),
          vy: Math.max(-3, Math.min(3, (dLat / dt) * 16)),
        };
      } else {
        velocityRef.current = {
          vx: Math.max(-28, Math.min(28, (dx / dt) * 16)),
          vy: Math.max(-28, Math.min(28, (dy / dt) * 16)),
        };
        transformRef.current = clampTransform(
          {
            k: transformRef.current.k,
            tx: transformRef.current.tx + dx,
            ty: transformRef.current.ty + dy,
          },
          size.width,
          size.height
        );
      }
      if (hoverTarget) setHoverTarget(null);
      requestDraw();
      return;
    }

    if (measureActive) {
      setCanvasCursor('crosshair');
      if (layers.crosshair) requestDraw();
      return;
    }

    if (layers.faultPins) {
      const fltId = hitTestFaults(px, py, projectedFaultsRef.current, 10);
      if (fltId) {
        hoveredFaultRef.current = fltId;
        hoveredStationRef.current = null;
        hoveredCableRef.current = null;
        setCanvasCursor('pointer');
        setHoverTarget({ type: 'fault', id: fltId, x: px, y: py });
        requestDraw();
        return;
      }
    }

    const stId = hitTestStations(px, py, projectedStationsRef.current, 10);
    if (stId) {
      hoveredFaultRef.current = null;
      hoveredStationRef.current = stId;
      hoveredCableRef.current = null;
      setCanvasCursor('pointer');
      setHoverTarget({ type: 'station', id: stId, x: px, y: py });
      requestDraw();
      return;
    }

    const cbId = hitTestCables(px, py, projectedCablesRef.current, 9);
    if (cbId) {
      hoveredFaultRef.current = null;
      hoveredStationRef.current = null;
      hoveredCableRef.current = cbId;
      setCanvasCursor('pointer');
      setHoverTarget({ type: 'cable', id: cbId, x: px, y: py });
      requestDraw();
      return;
    }

    setCanvasCursor('grab');
    if (
      hoveredCableRef.current !== null ||
      hoveredStationRef.current !== null ||
      hoveredFaultRef.current !== null
    ) {
      hoveredCableRef.current = null;
      hoveredStationRef.current = null;
      hoveredFaultRef.current = null;
      setHoverTarget(null);
      requestDraw();
    } else if (layers.crosshair) {
      requestDraw();
    }
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const wasDragging = dragStateRef.current.active;
    const moved = dragStateRef.current.moved;
    const staleMs = performance.now() - dragStateRef.current.lastMoveTime;
    dragStateRef.current.active = false;
    isInteractingRef.current = false;
    setCanvasCursor(measureActive ? 'crosshair' : hoverTarget ? 'pointer' : 'grab');

    if (staleMs > 60 || !moved) {
      velocityRef.current = { vx: 0, vy: 0 };
    } else if (!prefersReducedMotion) {
      requestDraw();
    }

    if (wasDragging && !moved) {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;

      if (measureActive) {
        handleMeasureClick(px, py);
        return;
      }

      if (layers.faultPins) {
        const fltId = hitTestFaults(px, py, projectedFaultsRef.current, 12);
        const flt = fltId ? FAULT_BY_ID.get(fltId) : null;
        if (flt) {
          onSelectFaultPin(flt);
          return;
        }
      }

      const stId = hitTestStations(px, py, projectedStationsRef.current, 11);
      if (stId) {
        onSelect({ type: 'station', id: stId });
        panIfOccludedByDesktopDrawer(px, py);
        return;
      }

      const cbId = hitTestCables(px, py, projectedCablesRef.current, 10);
      if (cbId) {
        onSelect({ type: 'cable', id: cbId });
        panIfOccludedByDesktopDrawer(px, py);
        return;
      }

      if (focusedFault) onClearFaultFocus();
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (measureActive) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const fx = e.clientX - rect.left;
    const fy = e.clientY - rect.top;

    if (
      hitTestStations(fx, fy, projectedStationsRef.current, 11) ||
      hitTestCables(fx, fy, projectedCablesRef.current, 10)
    ) {
      return;
    }

    if (mapMode === '3d') {
      const nextZoom = clampGlobeZoom(globeRef.current.zoom * 1.5);
      globeRef.current = { ...globeRef.current, zoom: nextZoom };
      maybeLoad50mLand(nextZoom);
      syncHudScale();
      requestDraw();
      return;
    }

    const next = zoomAtPoint(
      transformRef.current,
      transformRef.current.k * 1.8,
      fx,
      fy,
      size.width,
      size.height
    );
    if (prefersReducedMotion) {
      transformRef.current = next;
      maybeLoad50mLand(next.k);
      syncHudScale();
      requestDraw();
      return;
    }
    fly2dRef.current = {
      start: { ...transformRef.current },
      end: next,
      startTime: performance.now(),
      durationMs: 240,
    };
    requestDraw();
  };

  const handleMouseLeave = () => {
    dragStateRef.current.active = false;
    isInteractingRef.current = false;
    pointerScreenRef.current = null;
    if (coordsTextRef.current) {
      coordsTextRef.current.textContent = formatCoordinates(null);
    }
    setCanvasCursor(measureActive ? 'crosshair' : 'grab');
    hoveredCableRef.current = null;
    hoveredStationRef.current = null;
    hoveredFaultRef.current = null;
    setHoverTarget(null);
    requestDraw();
  };

  // Touch handlers (2D pan/pinch AND 3D spherical rotation/pinch!)
  const resetTouchState = () => {
    dragStateRef.current.active = false;
    pinchStateRef.current.active = false;
    isInteractingRef.current = false;
    velocityRef.current = { vx: 0, vy: 0 };
    requestDraw();
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    fly2dRef.current = null;
    fly3dRef.current = null;
    velocityRef.current = { vx: 0, vy: 0 };
    isInteractingRef.current = true;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();

    if (e.touches.length === 2) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      if (!t0 || !t1) return;
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const midX = (t0.clientX + t1.clientX) * 0.5 - rect.left;
      const midY = (t0.clientY + t1.clientY) * 0.5 - rect.top;
      pinchStateRef.current = { active: true, lastDist: dist, lastMidX: midX, lastMidY: midY };
      dragStateRef.current.active = false;
    } else if (e.touches.length === 1) {
      const t0 = e.touches[0];
      if (!t0) return;
      pinchStateRef.current.active = false;
      dragStateRef.current = {
        active: true,
        startX: t0.clientX,
        startY: t0.clientY,
        lastX: t0.clientX,
        lastY: t0.clientY,
        lastMoveTime: performance.now(),
        moved: false,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();

    if (e.touches.length === 2 && pinchStateRef.current.active) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      if (!t0 || !t1) return;
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const midX = (t0.clientX + t1.clientX) * 0.5 - rect.left;
      const midY = (t0.clientY + t1.clientY) * 0.5 - rect.top;
      const scaleFactor = dist / Math.max(pinchStateRef.current.lastDist, 1);

      if (mapMode === '3d') {
        globeRef.current = {
          ...globeRef.current,
          zoom: clampGlobeZoom(globeRef.current.zoom * scaleFactor),
        };
        maybeLoad50mLand(globeRef.current.zoom);
      } else {
        const panDx = midX - pinchStateRef.current.lastMidX;
        const panDy = midY - pinchStateRef.current.lastMidY;
        const zoomed = zoomAtPoint(
          {
            k: transformRef.current.k,
            tx: transformRef.current.tx + panDx,
            ty: transformRef.current.ty + panDy,
          },
          transformRef.current.k * scaleFactor,
          midX,
          midY,
          size.width,
          size.height
        );
        transformRef.current = zoomed;
        maybeLoad50mLand(zoomed.k);
      }

      pinchStateRef.current.lastDist = dist;
      pinchStateRef.current.lastMidX = midX;
      pinchStateRef.current.lastMidY = midY;
      syncHudScale();
      requestDraw();
      return;
    }

    if (e.touches.length === 1 && dragStateRef.current.active) {
      const t0 = e.touches[0];
      if (!t0) return;
      const now = performance.now();
      const dx = t0.clientX - dragStateRef.current.lastX;
      const dy = t0.clientY - dragStateRef.current.lastY;
      const dt = Math.max(now - dragStateRef.current.lastMoveTime, 8);
      dragStateRef.current.lastX = t0.clientX;
      dragStateRef.current.lastY = t0.clientY;
      dragStateRef.current.lastMoveTime = now;

      if (
        Math.hypot(
          t0.clientX - dragStateRef.current.startX,
          t0.clientY - dragStateRef.current.startY
        ) > 6
      ) {
        dragStateRef.current.moved = true;
      }

      if (mapMode === '3d') {
        const sens = 0.34 / globeRef.current.zoom;
        const dLon = -dx * sens;
        const dLat = dy * sens;
        globeRef.current = {
          lon: normalizeLon(globeRef.current.lon + dLon),
          lat: clampGlobeLat(globeRef.current.lat + dLat),
          zoom: globeRef.current.zoom,
        };
        velocityRef.current = {
          vx: Math.max(-4, Math.min(4, (dLon / dt) * 16)),
          vy: Math.max(-3, Math.min(3, (dLat / dt) * 16)),
        };
      } else {
        velocityRef.current = {
          vx: Math.max(-24, Math.min(24, (dx / dt) * 16)),
          vy: Math.max(-24, Math.min(24, (dy / dt) * 16)),
        };
        transformRef.current = clampTransform(
          {
            k: transformRef.current.k,
            tx: transformRef.current.tx + dx,
            ty: transformRef.current.ty + dy,
          },
          size.width,
          size.height
        );
      }
      requestDraw();
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length === 1) {
      const remaining = e.touches[0];
      pinchStateRef.current.active = false;
      if (remaining) {
        dragStateRef.current = {
          active: true,
          startX: remaining.clientX,
          startY: remaining.clientY,
          lastX: remaining.clientX,
          lastY: remaining.clientY,
          lastMoveTime: performance.now(),
          moved: true,
        };
      }
      return;
    }

    const wasTap =
      dragStateRef.current.active &&
      !dragStateRef.current.moved &&
      !pinchStateRef.current.active;
    const tapX = dragStateRef.current.startX;
    const tapY = dragStateRef.current.startY;
    const staleMs = performance.now() - dragStateRef.current.lastMoveTime;

    if (e.touches.length === 0) {
      dragStateRef.current.active = false;
      pinchStateRef.current.active = false;
      isInteractingRef.current = false;
      if (staleMs > 60 || wasTap) {
        velocityRef.current = { vx: 0, vy: 0 };
      }
      requestDraw();
    }

    if (wasTap) {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const px = tapX - rect.left;
      const py = tapY - rect.top;

      if (measureActive) {
        handleMeasureClick(px, py);
        return;
      }

      if (layers.faultPins) {
        const fltId = hitTestFaults(px, py, projectedFaultsRef.current, 22);
        const flt = fltId ? FAULT_BY_ID.get(fltId) : null;
        if (flt) {
          onSelectFaultPin(flt);
          return;
        }
      }

      const stId = hitTestStations(px, py, projectedStationsRef.current, 20);
      if (stId) {
        onSelect({ type: 'station', id: stId });
        return;
      }

      const cbId = hitTestCables(px, py, projectedCablesRef.current, 18);
      if (cbId) {
        onSelect({ type: 'cable', id: cbId });
        return;
      }

      const now = performance.now();
      if (
        now - lastTapRef.current.time < 300 &&
        Math.hypot(px - lastTapRef.current.x, py - lastTapRef.current.y) < 28
      ) {
        if (mapMode === '3d') {
          globeRef.current = {
            ...globeRef.current,
            zoom: clampGlobeZoom(globeRef.current.zoom * 1.5),
          };
          maybeLoad50mLand(globeRef.current.zoom);
        } else {
          const next = zoomAtPoint(
            transformRef.current,
            transformRef.current.k * 1.8,
            px,
            py,
            size.width,
            size.height
          );
          transformRef.current = next;
          maybeLoad50mLand(next.k);
        }
        syncHudScale();
        requestDraw();
        lastTapRef.current.time = 0;
      } else {
        lastTapRef.current = { time: now, x: px, y: py };
      }
    }
  };

  const panFromMiniMapEvent = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const mini = miniMapCanvasRef.current;
    if (!mini) return;
    const rect = mini.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const lonLat = miniMapProjection.invert?.([mx, my]);
    if (!lonLat || !Number.isFinite(lonLat[0]) || !Number.isFinite(lonLat[1])) return;
    fly2dRef.current = null;
    velocityRef.current = { vx: 0, vy: 0 };
    transformRef.current = computeFlyToTransform(
      flatProjection,
      [lonLat[0], lonLat[1]],
      transformRef.current.k,
      size.width,
      size.height,
      rightInsetPx
    );
    requestDraw();
  };

  const stepZoom = (deltaFactor: number) => {
    fly2dRef.current = null;
    fly3dRef.current = null;
    velocityRef.current = { vx: 0, vy: 0 };
    if (mapMode === '3d') {
      globeRef.current = {
        ...globeRef.current,
        zoom: clampGlobeZoom(globeRef.current.zoom * deltaFactor),
      };
      maybeLoad50mLand(globeRef.current.zoom);
      syncHudScale();
      requestDraw();
      return;
    }
    const next = zoomAtPoint(
      transformRef.current,
      transformRef.current.k * deltaFactor,
      (size.width - rightInsetPx) * 0.5,
      size.height * 0.5,
      size.width,
      size.height
    );
    transformRef.current = next;
    maybeLoad50mLand(next.k);
    syncHudScale();
    requestDraw();
  };

  const handleFitAll = () => {
    velocityRef.current = { vx: 0, vy: 0 };
    if (mapMode === '3d') {
      if (prefersReducedMotion) {
        globeRef.current = { ...INITIAL_GLOBE };
        syncHudScale();
        requestDraw();
        return;
      }
      fly3dRef.current = {
        start: { ...globeRef.current },
        end: { ...INITIAL_GLOBE },
        startTime: performance.now(),
        durationMs: 280,
      };
      requestDraw();
      return;
    }

    if (prefersReducedMotion) {
      transformRef.current = INITIAL_TRANSFORM;
      syncHudScale();
      requestDraw();
      return;
    }
    fly2dRef.current = {
      start: { ...transformRef.current },
      end: INITIAL_TRANSFORM,
      startTime: performance.now(),
      durationMs: 260,
    };
    requestDraw();
  };

  const hoveredCable = hoverTarget?.type === 'cable' ? CABLE_BY_ID.get(hoverTarget.id) : null;
  const hoveredStation =
    hoverTarget?.type === 'station' ? STATION_BY_ID.get(hoverTarget.id) : null;
  const hoveredFault = hoverTarget?.type === 'fault' ? FAULT_BY_ID.get(hoverTarget.id) : null;

  const maxActiveZoom = mapMode === '3d' ? GLOBE_MAX_ZOOM : MAX_ZOOM;
  const minActiveZoom = mapMode === '3d' ? GLOBE_MIN_ZOOM : MIN_ZOOM;
  const touchButtonSize = isMobile || isTablet ? 'w-[44px] h-[44px]' : 'w-8 h-8';
  const visibleCanvasWidth = Math.max(0, size.width - rightInsetPx);

  const rightHudShiftStyle = {
    transform: rightInsetPx > 0 ? `translate3d(-${rightInsetPx}px, 0, 0)` : 'translate3d(0, 0, 0)',
    transition: 'transform var(--dur-std) var(--ease-decel)',
  };

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full overflow-hidden select-none"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
    >
      <canvas
        ref={canvasRef}
        aria-label={`Global subsea fiber-optic cable interactive ${mapMode === '3d' ? '3D orthographic globe' : '2D vector atlas'}`}
        role="img"
        className="block w-full h-full touch-none"
        style={{ cursor: measureActive ? 'crosshair' : 'grab' }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseLeave}
        onDoubleClick={handleDoubleClick}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={resetTouchState}
      />

      {/* Top-Left Instrument Control Bar: Status Filters + 2D/3D + Measure + History + Layers */}
      <div ref={layersPopoverRef} className="absolute top-3 left-3 flex flex-col items-start gap-1.5 z-20 max-w-[calc(100%-24px)]">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Status Filter Pills */}
          <div
            className="flex items-center gap-1 p-1 border"
            style={{
              backgroundColor: 'var(--bg-surface-1)',
              borderColor: 'var(--border-hairline)',
              borderRadius: 'var(--radius-xs)',
            }}
            role="group"
            aria-label="Cable status filter"
          >
            {(
              [
                { key: 'ALL', label: 'ALL' },
                { key: 'ACTIVE', label: 'ACTIVE' },
                { key: 'FAULT_DEGRADED', label: isMobile ? 'FAULT' : 'FAULT / DEGRADED' },
              ] as const
            ).map((item) => {
              const active = atlasFilter === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onFilterChange(item.key)}
                  aria-pressed={active}
                  className="mono-data text-[11px] px-2 tracking-wider uppercase transition-colors"
                  style={{
                    minWidth: isTablet ? '44px' : undefined,
                    minHeight: isTablet ? '44px' : isMobile ? '36px' : '26px',
                    borderRadius: 'var(--radius-xs)',
                    backgroundColor: active ? 'var(--accent-signal-dim)' : 'transparent',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    border: active
                      ? '1px solid var(--accent-signal-border)'
                      : '1px solid transparent',
                  }}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* 2D Atlas / 3D Globe Toggle */}
          <div
            className="flex items-center gap-0.5 p-1 border"
            style={{
              backgroundColor: 'var(--bg-surface-1)',
              borderColor: 'var(--border-hairline)',
              borderRadius: 'var(--radius-xs)',
            }}
            role="group"
            aria-label="Map projection mode"
          >
            {(['2d', '3d'] as const).map((m) => {
              const active = mapMode === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => onMapModeChange(m)}
                  aria-pressed={active}
                  aria-label={m === '3d' ? '3D Orthographic Globe (Shortcut G)' : '2D Natural Earth Atlas (Shortcut G)'}
                  className="mono-data text-[11px] px-2 tracking-wider uppercase"
                  style={{
                    minWidth: isTablet ? '44px' : isMobile ? '36px' : undefined,
                    minHeight: isTablet ? '44px' : isMobile ? '36px' : '26px',
                    borderRadius: 'var(--radius-xs)',
                    backgroundColor: active ? 'var(--accent-signal-dim)' : 'transparent',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    border: active
                      ? '1px solid var(--accent-signal-border)'
                      : '1px solid transparent',
                  }}
                >
                  {m.toUpperCase()}
                </button>
              );
            })}
          </div>

          {/* Measure Geodesic Ruler Toggle */}
          {!isMobile && (
            <button
              type="button"
              onClick={onToggleMeasure}
              aria-pressed={measureActive}
              aria-label="Toggle Geodesic Distance & Latency Ruler (Shortcut M)"
              className="mono-data text-[11px] px-2.5 flex items-center gap-1.5 border transition-colors"
              style={{
                minHeight: isTablet ? '44px' : '36px',
                backgroundColor: measureActive ? 'var(--accent-signal-dim)' : 'var(--bg-surface-1)',
                borderColor: measureActive ? 'var(--accent-signal-border)' : 'var(--border-hairline)',
                color: measureActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              <Ruler size={13} strokeWidth={1.75} style={{ color: measureActive ? 'var(--accent-signal)' : undefined }} />
              <span>MEASURE</span>
            </button>
          )}

          {/* Backbone RFS History Scrubber Toggle */}
          {!isMobile && (
            <button
              type="button"
              onClick={onToggleTimeline}
              aria-pressed={timelineOpen}
              aria-label="Toggle Subsea RFS Commissioning Timeline (Shortcut T)"
              className="mono-data text-[11px] px-2.5 flex items-center gap-1.5 border transition-colors"
              style={{
                minHeight: isTablet ? '44px' : '36px',
                backgroundColor: timelineOpen ? 'var(--accent-signal-dim)' : 'var(--bg-surface-1)',
                borderColor: timelineOpen ? 'var(--accent-signal-border)' : 'var(--border-hairline)',
                color: timelineOpen ? 'var(--text-primary)' : 'var(--text-secondary)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              <Clock size={13} strokeWidth={1.75} style={{ color: timelineOpen ? 'var(--accent-signal)' : undefined }} />
              <span>HISTORY</span>
            </button>
          )}

          {/* Layers Popover Toggle */}
          <button
            type="button"
            onClick={() => setLayersOpen((prev) => !prev)}
            aria-expanded={layersOpen}
            aria-label="Toggle map layers and projection center"
            className="mono-data text-[11px] flex items-center justify-center gap-1.5 border transition-colors shrink-0"
            style={{
              minWidth: isMobile ? '44px' : undefined,
              paddingInline: isMobile ? '0px' : '10px',
              minHeight: isMobile || isTablet ? '44px' : '36px',
              backgroundColor: layersOpen ? 'var(--bg-surface-2)' : 'var(--bg-surface-1)',
              borderColor: layersOpen ? 'var(--accent-signal-border)' : 'var(--border-hairline)',
              color: layersOpen ? 'var(--text-primary)' : 'var(--text-secondary)',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            <Layers size={14} strokeWidth={1.75} style={{ color: layersOpen ? 'var(--accent-signal)' : undefined }} />
            {!isMobile && <span>LAYERS</span>}
          </button>
        </div>

        {/* Collapsible Layers, Lenses, Ownership & Export Popover */}
        {layersOpen && (
          <div
            className="w-[268px] max-h-[72dvh] overflow-y-auto meridian-scroll p-3 border flex flex-col gap-3"
            style={{
              backgroundColor: 'var(--bg-surface-1)',
              borderColor: 'var(--border-strong)',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            {isMobile && (
              <div>
                <div className="micro-label mb-1">FIELD INSTRUMENTS</div>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      onToggleMeasure();
                      setLayersOpen(false);
                    }}
                    aria-pressed={measureActive}
                    className="mono-data text-[10px] min-h-[44px] border flex items-center justify-center gap-1.5"
                    style={{
                      borderRadius: 'var(--radius-xs)',
                      borderColor: measureActive
                        ? 'var(--accent-signal-border)'
                        : 'var(--border-hairline)',
                      backgroundColor: measureActive
                        ? 'var(--accent-signal-dim)'
                        : 'var(--bg-surface-2)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <Ruler size={12} /> MEASURE
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onToggleTimeline();
                      setLayersOpen(false);
                    }}
                    aria-pressed={timelineOpen}
                    className="mono-data text-[10px] min-h-[44px] border flex items-center justify-center gap-1.5"
                    style={{
                      borderRadius: 'var(--radius-xs)',
                      borderColor: timelineOpen
                        ? 'var(--accent-signal-border)'
                        : 'var(--border-hairline)',
                      backgroundColor: timelineOpen
                        ? 'var(--accent-signal-dim)'
                        : 'var(--bg-surface-2)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <Clock size={12} /> HISTORY
                  </button>
                </div>
              </div>
            )}

            {/* Analytical Cartographic Lens */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="micro-label">ANALYTICAL LENS</span>
                <span className="mono-data text-[10px]" style={{ color: 'var(--accent-signal)' }}>
                  {visualLens.toUpperCase()}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { key: 'status', label: 'STATUS' },
                    { key: 'capacity', label: 'CAPACITY' },
                    { key: 'vintage', label: 'VINTAGE' },
                  ] as const
                ).map((lens) => {
                  const active = visualLens === lens.key;
                  return (
                    <button
                      key={lens.key}
                      type="button"
                      onClick={() => onVisualLensChange(lens.key)}
                      aria-pressed={active}
                      className="mono-data text-[10px] border"
                      style={{
                        minHeight: isMobile || isTablet ? '40px' : '28px',
                        borderRadius: 'var(--radius-xs)',
                        borderColor: active
                          ? 'var(--accent-signal-border)'
                          : 'var(--border-hairline)',
                        backgroundColor: active
                          ? 'var(--accent-signal-dim)'
                          : 'var(--bg-surface-2)',
                        color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                      }}
                    >
                      {lens.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Ownership / Hyperscaler Filter */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="micro-label">OWNERSHIP FILTER</span>
                <span className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  {ownerFilter}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { key: 'ALL', label: 'ALL' },
                    { key: 'GOOGLE', label: 'GOOGLE' },
                    { key: 'META', label: 'META' },
                    { key: 'MICROSOFT', label: 'MSFT' },
                    { key: 'AMAZON', label: 'AWS' },
                    { key: 'CONSORTIA', label: 'TELCO' },
                  ] as const
                ).map((own) => {
                  const active = ownerFilter === own.key;
                  return (
                    <button
                      key={own.key}
                      type="button"
                      onClick={() => onOwnerFilterChange(own.key)}
                      aria-pressed={active}
                      className="mono-data text-[10px] border"
                      style={{
                        minHeight: isMobile || isTablet ? '36px' : '26px',
                        borderRadius: 'var(--radius-xs)',
                        borderColor: active
                          ? 'var(--accent-signal-border)'
                          : 'var(--border-hairline)',
                        backgroundColor: active
                          ? 'var(--accent-signal-dim)'
                          : 'var(--bg-surface-2)',
                        color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                      }}
                    >
                      {own.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="micro-label">PROJECTION CENTER</span>
                <span className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  {mapMode === '3d' ? 'ORTHOGRAPHIC' : `${centerLon}°`}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1">
                {(
                  [
                    { lon: 0, label: '0° ATLANTIC' },
                    { lon: 180, label: '180° PACIFIC' },
                  ] as const
                ).map((opt) => {
                  const active =
                    opt.lon === 0 ? Math.abs(centerLon) <= 45 : Math.abs(centerLon) >= 135;
                  return (
                    <button
                      key={opt.lon}
                      type="button"
                      onClick={() => onManualCenterLon(opt.lon)}
                      aria-pressed={active}
                      className="mono-data text-[10px] py-1.5 border"
                      style={{
                        minHeight: isTablet ? '40px' : undefined,
                        borderRadius: 'var(--radius-xs)',
                        borderColor: active
                          ? 'var(--accent-signal-border)'
                          : 'var(--border-hairline)',
                        backgroundColor: active
                          ? 'var(--accent-signal-dim)'
                          : 'var(--bg-surface-2)',
                        color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <div className="micro-label mb-0.5">CARTOGRAPHIC LAYERS</div>
              {(
                [
                  { key: 'graticule', label: '15° Graticule Grid' },
                  { key: 'terminator', label: 'Solar Day/Night' },
                  { key: 'tectonics', label: 'Ridges & Trenches' },
                  { key: 'labels', label: 'Station Labels' },
                  { key: 'faultPins', label: 'Active Fault Pins' },
                  ...(!isMobile
                    ? [{ key: 'crosshair' as const, label: 'Cursor Reticle' }]
                    : []),
                ] as const
              ).map((item) => {
                const enabled = layers[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() =>
                      setLayers((prev) => ({ ...prev, [item.key]: !prev[item.key] }))
                    }
                    aria-pressed={enabled}
                    className="flex items-center justify-between px-2 py-1.5 border text-left"
                    style={{
                      minHeight: isMobile || isTablet ? '40px' : '28px',
                      borderColor: 'var(--border-hairline)',
                      backgroundColor: enabled ? 'var(--bg-surface-2)' : 'transparent',
                      borderRadius: 'var(--radius-xs)',
                    }}
                  >
                    <span className="text-[12px]" style={{ color: 'var(--text-primary)' }}>
                      {item.label}
                    </span>
                    <span
                      className="mono-data text-[10px]"
                      style={{ color: enabled ? 'var(--accent-signal)' : 'var(--text-muted)' }}
                    >
                      {enabled ? 'ON' : 'OFF'}
                    </span>
                  </button>
                );
              })}

              {mapMode === '3d' && !prefersReducedMotion && (
                <button
                  type="button"
                  onClick={() => setGlobeSpin((prev) => !prev)}
                  aria-pressed={globeSpin}
                  className="flex items-center justify-between px-2 py-1.5 border text-left"
                  style={{
                    minHeight: isMobile || isTablet ? '40px' : '28px',
                    borderColor: globeSpin
                      ? 'var(--accent-signal-border)'
                      : 'var(--border-hairline)',
                    backgroundColor: globeSpin ? 'var(--accent-signal-dim)' : 'transparent',
                    borderRadius: 'var(--radius-xs)',
                  }}
                >
                  <span className="text-[12px] inline-flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                    <RotateCw size={12} /> Sidereal Drift (3D)
                  </span>
                  <span
                    className="mono-data text-[10px]"
                    style={{ color: globeSpin ? 'var(--accent-signal)' : 'var(--text-muted)' }}
                  >
                    {globeSpin ? 'SPIN' : 'LOCK'}
                  </span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                exportMapPng();
                setLayersOpen(false);
              }}
              className="w-full mono-data text-[10px] tracking-wider border flex items-center justify-center gap-1.5 transition-colors hover:border-[var(--accent-signal-border)]"
              style={{
                minHeight: isMobile || isTablet ? '44px' : '30px',
                borderColor: 'var(--border-strong)',
                backgroundColor: 'var(--bg-surface-2)',
                color: 'var(--text-primary)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              <Download size={12} /> EXPORT ATLAS PNG
            </button>
          </div>
        )}

        {/* Active Lens / Ownership Compact Legend Bar */}
        {!layersOpen && (visualLens !== 'status' || ownerFilter !== 'ALL') && (
          <div
            className="flex items-center gap-2 px-2.5 py-1 border mono-data text-[10px]"
            style={{
              backgroundColor: 'var(--bg-surface-1)',
              borderColor: 'var(--border-hairline)',
              borderRadius: 'var(--radius-xs)',
              color: 'var(--text-secondary)',
            }}
          >
            {visualLens === 'capacity' && (
              <>
                <span className="micro-label">CAPACITY</span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-0.5 bg-[#343444]" /> &lt;60T
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-0.5 bg-[#684336]" /> 60–150T
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-1 bg-[#B85124]" /> 150–250T
                </span>
                <span className="inline-flex items-center gap-1" style={{ color: 'var(--accent-signal)' }}>
                  <span className="w-2.5 h-1 bg-[#FF5500]" /> 250T+
                </span>
              </>
            )}
            {visualLens === 'vintage' && (
              <>
                <span className="micro-label">VINTAGE</span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-0.5 bg-[#3F4858]" /> 2016–19
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-0.5 bg-[#8A8A9E]" /> 2020–22
                </span>
                <span className="inline-flex items-center gap-1" style={{ color: 'var(--accent-signal)' }}>
                  <span className="w-2 h-0.5 bg-[#FF5500]" /> 2023–25
                </span>
              </>
            )}
            {ownerFilter !== 'ALL' && (
              <span style={{ color: 'var(--accent-signal)' }}>OWNER: {ownerFilter}</span>
            )}
            <button
              type="button"
              onClick={() => {
                onVisualLensChange('status');
                onOwnerFilterChange('ALL');
              }}
              className="px-1 border"
              style={{
                borderColor: 'var(--border-strong)',
                color: 'var(--text-muted)',
                borderRadius: 'var(--radius-xs)',
              }}
              aria-label="Reset lens and ownership filter"
            >
              RESET
            </button>
          </div>
        )}

        {/* Geodesic Measure Ruler Readout Card */}
        {measureActive && (
          <div
            className="w-[274px] p-3 border flex flex-col gap-2"
            style={{
              backgroundColor: 'var(--bg-surface-1)',
              borderColor: 'var(--accent-signal-border)',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="micro-label" style={{ color: 'var(--accent-signal)' }}>
                GEODESIC LATENCY RULER
              </span>
              <div className="flex items-center gap-1">
                {(measurePoints.a || measurePoints.b) && (
                  <button
                    type="button"
                    onClick={() => setMeasurePoints({ a: null, b: null })}
                    className="mono-data text-[10px] px-1.5 py-0.5 border"
                    style={{
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-secondary)',
                      borderRadius: 'var(--radius-xs)',
                    }}
                  >
                    CLEAR
                  </button>
                )}
                <button
                  type="button"
                  onClick={onToggleMeasure}
                  aria-label="Exit geodesic measure mode"
                  className="w-6 h-6 flex items-center justify-center border"
                  style={{
                    borderColor: 'var(--border-hairline)',
                    color: 'var(--text-secondary)',
                    borderRadius: 'var(--radius-xs)',
                  }}
                >
                  <X size={12} />
                </button>
              </div>
            </div>

            {!measurePoints.a ? (
              <div className="mono-data text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                CLICK ANY COORDINATE FOR POINT A
              </div>
            ) : !measurement ? (
              <div className="flex flex-col gap-1 mono-data text-[11px]">
                <div style={{ color: 'var(--text-muted)' }}>
                  PT-A: {formatCoordinates(measurePoints.a)}
                </div>
                <div style={{ color: 'var(--text-primary)' }}>
                  CLICK SECOND COORDINATE FOR POINT B
                </div>
              </div>
            ) : (
              <>
                <div className="mono-data text-[10px] flex flex-col gap-0.5" style={{ color: 'var(--text-muted)' }}>
                  <div>A: {formatCoordinates(measurement.pointA)}</div>
                  <div>B: {formatCoordinates(measurement.pointB)}</div>
                </div>
                <div className="grid grid-cols-2 gap-1.5 pt-1.5 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
                  <div>
                    <div className="micro-label">GEODESIC</div>
                    <div className="mono-data text-[14px] font-medium" style={{ color: 'var(--accent-signal)' }}>
                      {measurement.distanceKm.toLocaleString()} km
                    </div>
                  </div>
                  <div>
                    <div className="micro-label">BEARING</div>
                    <div className="mono-data text-[14px]" style={{ color: 'var(--text-primary)' }}>
                      {measurement.bearingDeg.toFixed(1)}°
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1 pt-1.5 border-t mono-data text-[10px]" style={{ borderColor: 'var(--border-hairline)' }}>
                  <div>
                    <div className="text-[9px]" style={{ color: 'var(--text-muted)' }}>VACUUM</div>
                    <div style={{ color: 'var(--text-secondary)' }}>{measurement.vacuumRttMs.toFixed(1)}ms</div>
                  </div>
                  <div>
                    <div className="text-[9px]" style={{ color: 'var(--text-muted)' }}>G.654.E</div>
                    <div style={{ color: 'var(--text-primary)' }}>{measurement.silicaRttMs.toFixed(1)}ms</div>
                  </div>
                  <div>
                    <div className="text-[9px]" style={{ color: 'var(--text-muted)' }}>HCF</div>
                    <div style={{ color: 'var(--accent-signal)' }}>{measurement.hollowCoreRttMs.toFixed(1)}ms</div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Focused Coordinate Banner Pill (Command Palette Fly-To) */}
      {focusedCoord && !focusedFault && (
        <div
          className="absolute top-3 right-3 z-20 flex items-center gap-2 px-2.5 py-1.5 border"
          style={{
            ...rightHudShiftStyle,
            backgroundColor: 'var(--bg-surface-1)',
            borderColor: 'var(--accent-signal-border)',
            borderRadius: 'var(--radius-xs)',
          }}
        >
          <span
            className="inline-block w-1.5 h-1.5 shrink-0"
            style={{ backgroundColor: 'var(--accent-signal)' }}
          />
          <span className="mono-data text-[11px]" style={{ color: 'var(--text-primary)' }}>
            {formatCoordinates(focusedCoord)}
          </span>
          <button
            type="button"
            onClick={onClearFocusedCoord}
            className="mono-data text-[10px] px-1.5 py-0.5 border"
            style={{
              borderColor: 'var(--border-strong)',
              color: 'var(--text-secondary)',
              borderRadius: 'var(--radius-xs)',
            }}
            aria-label="Clear coordinate reticle"
          >
            CLEAR
          </button>
        </div>
      )}

      {/* Focused Fault Banner Pill */}
      {focusedFault && (
        <div
          className="absolute top-3 right-3 z-20 flex items-center gap-2 px-2.5 py-1.5 border"
          style={{
            ...rightHudShiftStyle,
            backgroundColor: 'var(--bg-surface-1)',
            borderColor: 'var(--status-fault)',
            borderRadius: 'var(--radius-xs)',
          }}
        >
          <span
            className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: 'var(--status-fault)' }}
          />
          <span className="mono-data text-[11px] truncate max-w-[190px]" style={{ color: 'var(--text-primary)' }}>
            {focusedFault.cableName}
          </span>
          <button
            type="button"
            onClick={onClearFaultFocus}
            className="mono-data text-[10px] px-1.5 py-0.5 border"
            style={{
              borderColor: 'var(--border-strong)',
              color: 'var(--text-secondary)',
              borderRadius: 'var(--radius-xs)',
            }}
            aria-label="Clear fault reticle"
          >
            CLEAR
          </button>
        </div>
      )}

      {/* Bottom-Left Imperative Coordinates, Mag, LOD & Scale Bar HUD */}
      <div
        className="absolute bottom-3 left-3 flex items-center gap-2.5 px-2.5 py-1.5 border pointer-events-none"
        style={{
          backgroundColor: 'var(--bg-surface-1)',
          borderColor: 'var(--border-hairline)',
          borderRadius: 'var(--radius-xs)',
        }}
      >
        {!isMobile && visibleCanvasWidth >= 680 && (
          <>
            <div className="flex items-center gap-1.5">
              <span className="micro-label">{mapMode === '3d' ? 'CTR' : 'POS'}</span>
              <span
                ref={(node) => {
                  if (mapMode === '3d') {
                    globeCtrRef.current = node;
                    coordsTextRef.current = null;
                  } else {
                    coordsTextRef.current = node;
                    globeCtrRef.current = null;
                  }
                  if (node && !node.textContent) {
                    node.textContent = formatCoordinates(
                      mapMode === '3d' ? [globeRef.current.lon, globeRef.current.lat] : null
                    );
                  }
                }}
                className="mono-data text-[11px]"
                style={{ color: 'var(--text-secondary)' }}
              />
            </div>
            <div
              className="w-px h-3"
              style={{ backgroundColor: 'var(--border-hairline)' }}
              aria-hidden="true"
            />
          </>
        )}
        <div className="flex items-center gap-1.5">
          <span className="micro-label">MAG</span>
          <span className="mono-data text-[11px]" style={{ color: 'var(--text-primary)' }}>
            {zoomVal.toFixed(1)}x
          </span>
        </div>
        <div
          className="w-px h-3"
          style={{ backgroundColor: 'var(--border-hairline)' }}
          aria-hidden="true"
        />
        <div className="flex items-center gap-1.5">
          <span className="micro-label">LOD</span>
          <span className="mono-data text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {zoomVal >= 2.0 && land50mGeo ? '50M' : '110M'}
          </span>
        </div>
        {!isMobile && visibleCanvasWidth >= 540 && (
          <>
            <div
              className="w-px h-3"
              style={{ backgroundColor: 'var(--border-hairline)' }}
              aria-hidden="true"
            />
            <div className="flex items-center gap-2">
              <div
                className="relative h-2 border-l border-r border-b"
                style={{
                  width: `${scaleBar.widthPx}px`,
                  borderColor: 'var(--text-secondary)',
                }}
                aria-hidden="true"
              />
              <span className="mono-data text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                {scaleBar.labelKm}
              </span>
            </div>
          </>
        )}
      </div>

      {/* Bottom-Right Stack: Spatial Mini-Map Inset + Zoom Controls */}
      <div
        className="absolute bottom-3 right-3 z-20 flex flex-col items-end gap-1.5"
        style={rightHudShiftStyle}
      >
        {showMiniMap && (
          <div
            className="border p-0.5"
            style={{
              backgroundColor: 'var(--bg-surface-1)',
              borderColor: 'var(--border-strong)',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            <canvas
              ref={miniMapCanvasRef}
              width={MINIMAP_W}
              height={MINIMAP_H}
              aria-label="Global viewport locator mini-map. Click or drag to pan."
              className="block cursor-crosshair"
              style={{ width: `${MINIMAP_W}px`, height: `${MINIMAP_H}px` }}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                miniMapDraggingRef.current = true;
                panFromMiniMapEvent(e);
              }}
              onPointerMove={(e) => {
                if (miniMapDraggingRef.current) panFromMiniMapEvent(e);
              }}
              onPointerUp={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
                miniMapDraggingRef.current = false;
              }}
            />
          </div>
        )}

        <div
          className="flex items-center gap-1 p-1 border"
          style={{
            backgroundColor: 'var(--bg-surface-1)',
            borderColor: 'var(--border-hairline)',
            borderRadius: 'var(--radius-xs)',
          }}
        >
          <button
            type="button"
            onClick={() => stepZoom(1.4)}
            disabled={zoomVal >= maxActiveZoom - 0.02}
            aria-label="Zoom in"
            className={`${touchButtonSize} flex items-center justify-center border transition-colors disabled:opacity-35`}
            style={{
              borderColor: 'var(--border-hairline)',
              backgroundColor: 'var(--bg-surface-2)',
              color: 'var(--text-primary)',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            <Plus size={14} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={() => stepZoom(1 / 1.4)}
            disabled={zoomVal <= minActiveZoom + 0.02}
            aria-label="Zoom out"
            className={`${touchButtonSize} flex items-center justify-center border transition-colors disabled:opacity-35`}
            style={{
              borderColor: 'var(--border-hairline)',
              backgroundColor: 'var(--bg-surface-2)',
              color: 'var(--text-primary)',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            <Minus size={14} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={handleFitAll}
            aria-label="Fit entire global subsea atlas"
            className="mono-data text-[11px] px-2.5 flex items-center gap-1.5 border transition-colors"
            style={{
              height: isMobile || isTablet ? '44px' : '32px',
              borderColor: 'var(--border-hairline)',
              backgroundColor: 'var(--bg-surface-2)',
              color: 'var(--text-secondary)',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            <Crosshair size={12} strokeWidth={1.75} />
            <span>FIT ALL</span>
          </button>
        </div>
      </div>

      {/* Hover Telemetry Tooltip */}
      {!isMobile && !measureActive && hoverTarget && (hoveredCable || hoveredStation || hoveredFault) && (
        <div
          className="absolute pointer-events-none z-20 px-2.5 py-2 border"
          style={{
            left: Math.min(hoverTarget.x + 14, size.width - rightInsetPx - 232),
            top: Math.min(size.height - 96, Math.max(12, hoverTarget.y - 12)),
            width: '220px',
            backgroundColor: 'var(--bg-surface-1)',
            borderColor: hoveredFault ? 'var(--status-fault)' : 'var(--border-strong)',
            borderRadius: 'var(--radius-xs)',
          }}
        >
          {hoveredFault ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="mono-data text-[10px]" style={{ color: 'var(--status-fault)' }}>
                  ACTIVE FAULT PIN
                </span>
                <span className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  -{hoveredFault.depthMeters}m
                </span>
              </div>
              <div className="mt-0.5 text-[12px] font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                {hoveredFault.cableName}
              </div>
              <div className="mt-0.5 mono-data text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                {hoveredFault.cause} · {hoveredFault.vesselName ?? 'DISPATCH'}
              </div>
            </>
          ) : hoveredCable ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <span
                  className="text-[12px] font-medium truncate"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {hoveredCable.name}
                </span>
                <span className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  RFS {hoveredCable.rfsYear}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between mono-data text-[11px]">
                <span style={{ color: 'var(--accent-signal)' }}>
                  {hoveredCable.designCapacityTbps} Tbps
                </span>
                <span style={{ color: 'var(--text-secondary)' }}>
                  {hoveredCable.lengthKm.toLocaleString()} km
                </span>
              </div>
            </>
          ) : hoveredStation ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <span
                  className="text-[12px] font-medium truncate"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {hoveredStation.city}
                </span>
                <span className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  {hoveredStation.countryCode}
                </span>
              </div>
              <div
                className="mt-0.5 text-[11px] truncate"
                style={{ color: 'var(--text-secondary)' }}
              >
                {hoveredStation.name}
              </div>
              <div className="mt-1 mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                {hoveredStation.connectedCableIds.length} SUBSEA TRUNKS
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* Accessible Screen-Reader Fallback Table */}
      <div className="sr-only">
        <h2>Subsea Cable Systems Directory</h2>
        <table>
          <thead>
            <tr>
              <th>Cable System</th>
              <th>Status</th>
              <th>Capacity</th>
              <th>Length</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {visibleCables.map((cable) => (
              <tr key={cable.id}>
                <td>{cable.name}</td>
                <td>{cable.status}</td>
                <td>{cable.designCapacityTbps} Tbps</td>
                <td>{cable.lengthKm} km</td>
                <td>
                  <button
                    type="button"
                    onClick={() => onSelect({ type: 'cable', id: cable.id })}
                  >
                    Inspect {cable.name}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
