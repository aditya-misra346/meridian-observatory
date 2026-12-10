import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { geoCircle, geoGraticule, geoPath, type GeoPermissibleObjects } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import land110mRaw from 'world-atlas/land-110m.json';
import { Crosshair, Layers, Minus, Plus } from 'lucide-react';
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
} from '../data/types';
import type { OpticalPathResult } from '../engine/opticalPhysics';
import { buildNightHemisphereGeo } from '../engine/solar';
import {
  INITIAL_TRANSFORM,
  MAX_ZOOM,
  MIN_ZOOM,
  buildGeodesicChains,
  clampTransform,
  computeBoundsTransform,
  computeFlyToTransform,
  computeScaleBar,
  createBaseProjection,
  formatCoordinates,
  interpolateAlongRoute,
  interpolateCoordAtDistanceKm,
  projectChainsToScreen,
  projectToScreen,
  screenToGeo,
  zoomAtPoint,
  type CameraTransform,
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
  selection: DossierSelection;
  compareCableId: string | null;
  onSelect: (selection: DossierSelection) => void;
  atlasFilter: AtlasFilter;
  onFilterChange: (filter: AtlasFilter) => void;
  simulatedPath: OpticalPathResult | null;
  failoverBaselinePath: OpticalPathResult | null;
  activeChokepointId: ChokepointId | null;
  pingElapsedMs: number | null;
  focusedFault: FaultEvent | null;
  onSelectFaultPin: (fault: FaultEvent) => void;
  onClearFaultFocus: () => void;
  cameraRequest: CameraTargetRequest | null;
  centerLon: number;
  onCenterLonChange: (lon: number) => void;
  layersToggleSeq: number;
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
  selection,
  compareCableId,
  onSelect,
  atlasFilter,
  onFilterChange,
  simulatedPath,
  failoverBaselinePath,
  activeChokepointId,
  pingElapsedMs,
  focusedFault,
  onSelectFaultPin,
  onClearFaultFocus,
  cameraRequest,
  centerLon,
  onCenterLonChange,
  layersToggleSeq,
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

  // 3-Tier Offscreen Canvases (Tier 0: Geography, Tier 1: Inactive Cable Network)
  const geoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const networkCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const geoCacheKeyRef = useRef<string>('');
  const networkCacheKeyRef = useRef<string>('');

  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 1200,
    height: 760,
  });
  const [zoomReadout, setZoomReadout] = useState(1.0);
  const [scaleBar, setScaleBar] = useState<ScaleBarSpec>({
    widthPx: 64,
    labelKm: '2,000 km',
  });
  const [cursorCoords, setCursorCoords] = useState<[number, number] | null>(null);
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

  // Update solar terminator polygon once per minute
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

  // Toggle layers popover when `L` keyboard shortcut increments layersToggleSeq
  const lastLayersSeqRef = useRef(layersToggleSeq);
  useEffect(() => {
    if (layersToggleSeq !== lastLayersSeqRef.current) {
      lastLayersSeqRef.current = layersToggleSeq;
      setLayersOpen((prev) => !prev);
    }
  }, [layersToggleSeq]);

  // Outside pointer-down and Escape dismissal for LAYERS popover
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

  // Camera, gesture, inertia & hit-test refs
  const transformRef = useRef<CameraTransform>(INITIAL_TRANSFORM);
  const lastHandledCameraReqIdRef = useRef<number>(0);
  const flyTargetRef = useRef<{
    start: CameraTransform;
    end: CameraTransform;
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

  const projection = useMemo(
    () => createBaseProjection(size.width, size.height, centerLon),
    [size.width, size.height, centerLon]
  );

  const miniMapProjection = useMemo(
    () => createBaseProjection(MINIMAP_W, MINIMAP_H, centerLon),
    [centerLon]
  );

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

  // Fetch immutable static 50m TopoJSON on demand at zoom >= 2.0x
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
        setSize({
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        });
      }
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    transformRef.current = clampTransform(transformRef.current, size.width, size.height);
    setScaleBar(computeScaleBar(projection, transformRef.current, size.width, size.height));
  }, [size.width, size.height, projection]);

  const hasAnimatedOverlay = Boolean(
    !prefersReducedMotion &&
      (selection?.type === 'cable' ||
        simulatedPath !== null ||
        focusedFault !== null ||
        pingElapsedMs !== null)
  );

  const renderFrameRef = useRef<(timestamp: number) => void>(() => {});

  const requestDraw = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = requestAnimationFrame((ts) => {
      rafIdRef.current = null;
      renderFrameRef.current(ts);
    });
  }, []);

  const syncHudScale = useCallback(() => {
    const t = transformRef.current;
    setZoomReadout(Number(t.k.toFixed(1)));
    setScaleBar(computeScaleBar(projection, t, size.width, size.height));
  }, [projection, size.width, size.height]);

  // Draw High-Zoom Spatial Mini-Map Inset (Desktop/Laptop when zoom >= 2.2x)
  const drawMiniMap = useCallback(() => {
    const mini = miniMapCanvasRef.current;
    if (!mini) return;
    const ctx = mini.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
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

    // Highlight active cable or simulated route in mini-map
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

    // Current viewport rectangle mapped onto mini-map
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
  }, [miniMapProjection, simulatedChains, selection, size.width, size.height, rightInsetPx]);

  // Main 3-Tier Canvas Draw Loop
  useEffect(() => {
    const drawFrame = (timestamp: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // 1. Advance fly-to camera or pan inertia
      let animatingCamera = false;
      const fly = flyTargetRef.current;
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
          flyTargetRef.current = null;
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
        velocityRef.current.vx = 0;
        velocityRef.current.vy = 0;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(size.width * dpr);
      const targetH = Math.round(size.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const t = transformRef.current;
      const stride = isMobile && isInteractingRef.current ? 2 : 1;
      const use50m = t.k >= 2.0 && land50mGeo !== null;
      const selectedCableId = selection?.type === 'cable' ? selection.id : null;
      const selectedStationId = selection?.type === 'station' ? selection.id : null;

      // === TIER 0: GEOGRAPHY OFFSCREEN CACHE (Ocean, Graticule, Terminator, Tectonics, Land) ===
      const geoKey = [
        targetW,
        targetH,
        t.k.toFixed(4),
        t.tx.toFixed(2),
        t.ty.toFixed(2),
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

          // Ocean floor
          gctx.fillStyle = '#09090B';
          gctx.fillRect(0, 0, size.width, size.height);

          gctx.save();
          gctx.translate(t.tx, t.ty);
          gctx.scale(t.k, t.k);

          const pathGen = geoPath(projection, gctx);

          // Sphere outline
          gctx.beginPath();
          pathGen({ type: 'Sphere' });
          gctx.strokeStyle = '#18181F';
          gctx.lineWidth = 1 / t.k;
          gctx.stroke();

          // 15° Graticule
          if (layers.graticule) {
            gctx.beginPath();
            pathGen(GRATICULE_15);
            gctx.strokeStyle = '#131318';
            gctx.lineWidth = 1 / t.k;
            gctx.stroke();
          }

          // Landmasses
          const activeLand = use50m && land50mGeo ? land50mGeo : LAND_110M_GEO;
          gctx.beginPath();
          pathGen(activeLand);
          gctx.fillStyle = '#111114';
          gctx.fill();
          gctx.strokeStyle = '#222228';
          gctx.lineWidth = 1 / t.k;
          gctx.stroke();

          // Real-Time Solar Terminator (clipped cleanly inside Sphere)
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
            gctx.lineWidth = 1 / t.k;
            gctx.stroke();
            gctx.restore();
          }

          gctx.restore();

          // Tectonic Ridges & Trenches
          if (layers.tectonics) {
            gctx.save();
            gctx.strokeStyle = '#1A1A24';
            gctx.lineWidth = 1;
            gctx.setLineDash([3, 4]);
            for (const entry of TECTONIC_CHAINS) {
              const sc = projectChainsToScreen(projection, t, entry.chains, size.width, stride);
              drawPolylineChains(gctx, sc);
              gctx.stroke();
              if (t.k >= 2.0 && sc[0]) {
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

        // Update cached station & fault projected coordinates on camera/projection change
        const nextStations: ProjectedStationNode[] = [];
        for (const station of LANDING_STATIONS) {
          const pt = projectToScreen(projection, t, station.coordinates);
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
          const pt = projectToScreen(projection, t, flt.coordinates);
          if (!pt) continue;
          if (pt[0] < -20 || pt[0] > size.width + 20 || pt[1] < -20 || pt[1] > size.height + 20) {
            continue;
          }
          nextFaults.push({ faultId: flt.id, x: pt[0], y: pt[1] });
        }
        projectedFaultsRef.current = nextFaults;
      }

      // === TIER 1: INACTIVE CABLE NETWORK CACHE (Zero geography redraw when selecting cables) ===
      const networkKey = [
        geoKey,
        stride,
        atlasFilter,
        selectedStationId ?? '',
        simulatedPath ? `${simulatedPath.originId}:${simulatedPath.destinationId}` : '',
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
            const screenChains = projectChainsToScreen(projection, t, rawChains, size.width, stride);
            screenMap.set(cable.id, screenChains);
            nextProjectedCables.push(buildProjectedCableGeometry(cable.id, screenChains));

            drawPolylineChains(nctx, screenChains);
            if (stationConnectedSet.has(cable.id)) {
              nctx.strokeStyle = 'rgba(255, 85, 0, 0.72)';
              nctx.lineWidth = 1.85;
            } else if (simulatedCableSet.has(cable.id)) {
              nctx.strokeStyle = 'rgba(255, 85, 0, 0.25)';
              nctx.lineWidth = 1.4;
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

      // Desktop Instrument Crosshair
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

      // Chokepoint Outage Hazard Circle Overlay
      if (chokepointCircleGeo && activeChokepointId) {
        const cp = CHOKEPOINT_BY_ID.get(activeChokepointId);
        ctx.save();
        ctx.translate(t.tx, t.ty);
        ctx.scale(t.k, t.k);
        const cpPath = geoPath(projection, ctx);
        ctx.beginPath();
        cpPath(chokepointCircleGeo);
        ctx.fillStyle = 'rgba(239, 68, 68, 0.10)';
        ctx.fill();
        ctx.strokeStyle = '#EF4444';
        ctx.lineWidth = 1.25 / t.k;
        ctx.setLineDash([4 / t.k, 3 / t.k]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        if (cp) {
          const cpPt = projectToScreen(projection, t, cp.coordinates);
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

      // Hovered Cable
      if (
        hoveredCableRef.current &&
        hoveredCableRef.current !== selectedCableId &&
        hoveredCableRef.current !== compareCableId
      ) {
        const hoverChains = cableScreenChainsMapRef.current.get(hoveredCableRef.current);
        if (hoverChains) {
          drawPolylineChains(ctx, hoverChains);
          ctx.strokeStyle = '#6E6E80';
          ctx.lineWidth = 1.9;
          ctx.stroke();
        }
      }

      // Side-by-Side Comparison Cable B (#F2F2F5 crisp 2px)
      if (compareCableId) {
        const cmpChains = cableScreenChainsMapRef.current.get(compareCableId);
        if (cmpChains && cmpChains.length > 0) {
          drawPolylineChains(ctx, cmpChains);
          ctx.strokeStyle = '#F2F2F5';
          ctx.lineWidth = 2.0;
          ctx.stroke();
        }
      }

      // Simulated Optical Path + Geodesic Reference + Failover Comparison + PING TRACE Photon Race
      if (simulatedPath) {
        const gcScreen = projectChainsToScreen(projection, t, greatCircleChains, size.width, 1);
        if (gcScreen.length > 0) {
          drawPolylineChains(ctx, gcScreen);
          ctx.strokeStyle = '#383846';
          ctx.lineWidth = 1.1;
          ctx.setLineDash([3, 5]);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        if (failoverBaselinePath && failoverChains.length > 0) {
          const failScreen = projectChainsToScreen(projection, t, failoverChains, size.width, stride);
          drawPolylineChains(ctx, failScreen);
          ctx.strokeStyle = 'rgba(239, 68, 68, 0.72)';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([5, 5]);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        if (simulatedChains.length > 0) {
          const simScreen = projectChainsToScreen(projection, t, simulatedChains, size.width, stride);
          drawPolylineChains(ctx, simScreen);
          ctx.strokeStyle = '#FF5500';
          ctx.lineWidth = 2.5;
          ctx.stroke();

          if (!prefersReducedMotion && pingElapsedMs === null) {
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

        // PING TRACE Live Photon Race: Fiber (#FF5500) vs Vacuum Great-Circle (#9494A3)
        if (pingElapsedMs !== null && !prefersReducedMotion) {
          // Fiber photon round-trip progress
          const fiberRoundTripFrac = Math.min(1, pingElapsedMs / Math.max(simulatedPath.operationalRttMs, 1));
          const fiberPathPos =
            fiberRoundTripFrac <= 0.5
              ? fiberRoundTripFrac * 2
              : (1 - fiberRoundTripFrac) * 2;
          const fiberGeo = interpolateAlongRoute(simulatedPath.routeWaypoints, fiberPathPos);
          if (fiberGeo) {
            const fp = projectToScreen(projection, t, fiberGeo);
            if (fp) {
              ctx.strokeStyle = '#FF5500';
              ctx.lineWidth = 1.5;
              ctx.strokeRect(fp[0] - 6, fp[1] - 6, 12, 12);
              ctx.fillStyle = '#F2F2F5';
              ctx.fillRect(fp[0] - 2.5, fp[1] - 2.5, 5, 5);
            }
          }

          // Vacuum reference photon racing along great-circle arc
          const vacRoundTripFrac = Math.min(1, pingElapsedMs / Math.max(simulatedPath.vacuumRttMs, 1));
          const vacPathPos =
            vacRoundTripFrac <= 0.5 ? vacRoundTripFrac * 2 : (1 - vacRoundTripFrac) * 2;
          const vacGeo = interpolateAlongRoute([simulatedPath.greatCircleWaypoints], vacPathPos);
          if (vacGeo) {
            const vp = projectToScreen(projection, t, vacGeo);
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

      // Selected Cable (#FF5500 + directional pulse + high-zoom EDFA repeater ticks)
      if (selectedCableId) {
        const selChains = cableScreenChainsMapRef.current.get(selectedCableId);
        if (selChains && selChains.length > 0) {
          drawPolylineChains(ctx, selChains);
          ctx.strokeStyle = '#FF5500';
          ctx.lineWidth = 2.5;
          ctx.stroke();

          if (t.k >= 3.0) {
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

      // Offshore Branching Unit (BU) Hollow Diamond Markers
      for (const bu of ALL_BRANCHING_UNITS) {
        const pt = projectToScreen(projection, t, bu.coords);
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
          else if (t.k >= 1.8) priority = 20;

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
          const box: [number, number, number, number] = [
            lx - 4,
            ly - 8,
            lx + textW + 4,
            ly + 8,
          ];

          if (box[2] > maxLabelRight || box[1] < 8 || box[3] > size.height - 8) {
            continue;
          }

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
      if (scrubCoord && scrubDistanceKm !== null) {
        const sp = projectToScreen(projection, t, scrubCoord);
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

      // Focused Fault Pulsing Reticle (#EF4444)
      if (focusedFault) {
        const fp = projectToScreen(projection, t, focusedFault.coordinates);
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

      // Keep mini-map synced when visible
      if (!isMobile && !isTablet && t.k >= 2.2) {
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
    size.width,
    size.height,
    projection,
    centerLon,
    visibleCables,
    selection,
    compareCableId,
    simulatedPath,
    simulatedChains,
    failoverBaselinePath,
    failoverChains,
    greatCircleChains,
    chokepointCircleGeo,
    activeChokepointId,
    pingElapsedMs,
    focusedFault,
    land50mGeo,
    nightHemisphereGeo,
    terminatorBucket,
    layers,
    scrubCoord,
    scrubDistanceKm,
    rightInsetPx,
    isMobile,
    isTablet,
    prefersReducedMotion,
    hasAnimatedOverlay,
    maybeLoad50mLand,
    syncHudScale,
    drawMiniMap,
    requestDraw,
  ]);

  // Execute each cameraRequest STRICTLY ONCE (fixes Bug #1 stale camera hijacking!)
  useEffect(() => {
    if (!cameraRequest || cameraRequest.id === lastHandledCameraReqIdRef.current) {
      return;
    }
    lastHandledCameraReqIdRef.current = cameraRequest.id;
    velocityRef.current = { vx: 0, vy: 0 };

    let target: CameraTransform = INITIAL_TRANSFORM;
    if (cameraRequest.kind === 'point' && cameraRequest.lonLat) {
      target = computeFlyToTransform(
        projection,
        cameraRequest.lonLat,
        cameraRequest.zoom ?? 3.6,
        size.width,
        size.height,
        rightInsetPx
      );
    } else if (cameraRequest.kind === 'bounds' && cameraRequest.waypoints) {
      target = computeBoundsTransform(
        projection,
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
      flyTargetRef.current = null;
      maybeLoad50mLand(target.k);
      syncHudScale();
      requestDraw();
      return;
    }

    flyTargetRef.current = {
      start: { ...transformRef.current },
      end: target,
      startTime: performance.now(),
      durationMs: 320,
    };
    requestDraw();
  }, [
    cameraRequest,
    projection,
    size.width,
    size.height,
    rightInsetPx,
    prefersReducedMotion,
    maybeLoad50mLand,
    syncHudScale,
    requestDraw,
  ]);

  // Non-passive wheel zoom toward cursor
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      flyTargetRef.current = null;
      velocityRef.current = { vx: 0, vy: 0 };
      const rect = canvas.getBoundingClientRect();
      const focalX = e.clientX - rect.left;
      const focalY = e.clientY - rect.top;
      const factor = Math.exp(-e.deltaY * 0.0018);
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
  }, [size.width, size.height, maybeLoad50mLand, syncHudScale, requestDraw]);

  const setCanvasCursor = (cursor: 'grab' | 'grabbing' | 'pointer') => {
    if (canvasRef.current) {
      canvasRef.current.style.cursor = cursor;
    }
  };

  // Smoothly pan camera left if user clicks an item directly underneath the desktop 420px drawer zone
  const panIfOccludedByDesktopDrawer = (clickX: number, clickY: number) => {
    if (isMobile || isTablet) return;
    const desktopDrawerWidth = 420;
    if (clickX <= size.width - desktopDrawerWidth - 24) return;
    const geo = screenToGeo(projection, transformRef.current, clickX, clickY);
    if (!geo) return;
    const target = computeFlyToTransform(
      projection,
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
    flyTargetRef.current = {
      start: { ...transformRef.current },
      end: target,
      startTime: performance.now(),
      durationMs: 260,
    };
    requestDraw();
  };

  // Mouse handlers
  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    flyTargetRef.current = null;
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
    const geo = screenToGeo(projection, transformRef.current, px, py);
    setCursorCoords(geo);

    if (dragStateRef.current.active) {
      const now = performance.now();
      const dx = e.clientX - dragStateRef.current.lastX;
      const dy = e.clientY - dragStateRef.current.lastY;
      const dt = Math.max(now - dragStateRef.current.lastMoveTime, 8);
      dragStateRef.current.lastX = e.clientX;
      dragStateRef.current.lastY = e.clientY;
      dragStateRef.current.lastMoveTime = now;

      velocityRef.current = {
        vx: Math.max(-28, Math.min(28, (dx / dt) * 16)),
        vy: Math.max(-28, Math.min(28, (dy / dt) * 16)),
      };

      if (
        Math.hypot(
          e.clientX - dragStateRef.current.startX,
          e.clientY - dragStateRef.current.startY
        ) > 4
      ) {
        dragStateRef.current.moved = true;
      }

      transformRef.current = clampTransform(
        {
          k: transformRef.current.k,
          tx: transformRef.current.tx + dx,
          ty: transformRef.current.ty + dy,
        },
        size.width,
        size.height
      );
      setHoverTarget(null);
      requestDraw();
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
      hoveredFaultRef.current !== null ||
      layers.crosshair
    ) {
      hoveredCableRef.current = null;
      hoveredStationRef.current = null;
      hoveredFaultRef.current = null;
      setHoverTarget(null);
      requestDraw();
    }
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const wasDragging = dragStateRef.current.active;
    const moved = dragStateRef.current.moved;
    const staleMs = performance.now() - dragStateRef.current.lastMoveTime;
    dragStateRef.current.active = false;
    isInteractingRef.current = false;
    setCanvasCursor(hoverTarget ? 'pointer' : 'grab');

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

      if (focusedFault) {
        onClearFaultFocus();
      }
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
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
    flyTargetRef.current = {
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
    setCursorCoords(null);
    setCanvasCursor('grab');
    hoveredCableRef.current = null;
    hoveredStationRef.current = null;
    hoveredFaultRef.current = null;
    setHoverTarget(null);
    requestDraw();
  };

  // Touch pan, pinch, 2->1 handoff, double-tap & touchcancel
  const resetTouchState = () => {
    dragStateRef.current.active = false;
    pinchStateRef.current.active = false;
    isInteractingRef.current = false;
    velocityRef.current = { vx: 0, vy: 0 };
    requestDraw();
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    flyTargetRef.current = null;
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
      pinchStateRef.current.lastDist = dist;
      pinchStateRef.current.lastMidX = midX;
      pinchStateRef.current.lastMidY = midY;
      maybeLoad50mLand(zoomed.k);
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

      velocityRef.current = {
        vx: Math.max(-24, Math.min(24, (dx / dt) * 16)),
        vy: Math.max(-24, Math.min(24, (dy / dt) * 16)),
      };

      if (
        Math.hypot(
          t0.clientX - dragStateRef.current.startX,
          t0.clientY - dragStateRef.current.startY
        ) > 6
      ) {
        dragStateRef.current.moved = true;
      }

      transformRef.current = clampTransform(
        {
          k: transformRef.current.k,
          tx: transformRef.current.tx + dx,
          ty: transformRef.current.ty + dy,
        },
        size.width,
        size.height
      );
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
        syncHudScale();
        requestDraw();
        lastTapRef.current.time = 0;
      } else {
        lastTapRef.current = { time: now, x: px, y: py };
      }
    }
  };

  // Interactive Mini-Map Pan
  const panFromMiniMapEvent = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const mini = miniMapCanvasRef.current;
    if (!mini) return;
    const rect = mini.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const lonLat = miniMapProjection.invert?.([mx, my]);
    if (!lonLat || !Number.isFinite(lonLat[0]) || !Number.isFinite(lonLat[1])) return;
    flyTargetRef.current = null;
    velocityRef.current = { vx: 0, vy: 0 };
    transformRef.current = computeFlyToTransform(
      projection,
      [lonLat[0], lonLat[1]],
      transformRef.current.k,
      size.width,
      size.height,
      rightInsetPx
    );
    requestDraw();
  };

  const stepZoom = (deltaFactor: number) => {
    flyTargetRef.current = null;
    velocityRef.current = { vx: 0, vy: 0 };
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
    if (prefersReducedMotion) {
      transformRef.current = INITIAL_TRANSFORM;
      syncHudScale();
      requestDraw();
      return;
    }
    flyTargetRef.current = {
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

  const touchButtonSize = isMobile || isTablet ? 'w-[44px] h-[44px]' : 'w-8 h-8';
  const rightHudShiftStyle = {
    transform: rightInsetPx > 0 ? `translate3d(-${rightInsetPx}px, 0, 0)` : 'translate3d(0, 0, 0)',
    transition: 'transform var(--dur-std) var(--ease-decel)',
  };

  const showMiniMap = !isMobile && !isTablet && zoomReadout >= 2.2;

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full overflow-hidden select-none"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
    >
      <canvas
        ref={canvasRef}
        aria-label="Global subsea fiber-optic cable interactive atlas"
        role="img"
        className="block w-full h-full touch-none"
        style={{ cursor: 'grab' }}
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

      {/* Top-Left Filter Pills & Layers Instrument Popover */}
      <div ref={layersPopoverRef} className="absolute top-3 left-3 flex flex-col items-start gap-1.5 z-20">
        <div className="flex flex-wrap items-center gap-1.5">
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
                    minHeight: isMobile || isTablet ? '36px' : '26px',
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

        {/* Collapsible Layers & Projection Control Popover */}
        {layersOpen && (
          <div
            className="w-[248px] p-3 border flex flex-col gap-3"
            style={{
              backgroundColor: 'var(--bg-surface-1)',
              borderColor: 'var(--border-strong)',
              borderRadius: 'var(--radius-xs)',
            }}
          >
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="micro-label">PROJECTION CENTER</span>
                <span className="mono-data text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  {centerLon}°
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
                      onClick={() => onCenterLonChange(opt.lon)}
                      aria-pressed={active}
                      className="mono-data text-[10px] py-1.5 border"
                      style={{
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
                      minHeight: isMobile || isTablet ? '36px' : '28px',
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
            </div>

            <div
              className="pt-2 border-t grid grid-cols-2 gap-1.5 mono-data text-[10px]"
              style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-secondary)' }}
            >
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-0.5 bg-[#2D2D38] inline-block" /> ACTIVE TRUNK
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-0.5 bg-[#FF5500] inline-block" /> SELECTED
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#EAB308] inline-block" /> DEGRADED
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#EF4444] inline-block" /> FAULT PIN
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-0.5 bg-[#6366F1] inline-block" /> PLANNED
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 border border-[#9494A3] rotate-45 inline-block" /> OFFSHORE BU
              </span>
            </div>
          </div>
        )}
      </div>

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

      {/* Bottom-Left Coordinates, Magnification, LOD & Calibrated Metric Scale Bar */}
      <div
        className="absolute bottom-3 left-3 flex items-center gap-2.5 px-2.5 py-1.5 border pointer-events-none"
        style={{
          backgroundColor: 'var(--bg-surface-1)',
          borderColor: 'var(--border-hairline)',
          borderRadius: 'var(--radius-xs)',
        }}
      >
        {!isMobile && size.width >= 680 && (
          <>
            <div className="flex items-center gap-1.5">
              <span className="micro-label">POS</span>
              <span className="mono-data text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                {formatCoordinates(cursorCoords)}
              </span>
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
            {zoomReadout.toFixed(1)}x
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
            {zoomReadout >= 2.0 && land50mGeo ? '50M' : '110M'}
          </span>
        </div>
        {!isMobile && size.width >= 540 && (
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

      {/* Bottom-Right Stack: Spatial Mini-Map Inset (k >= 2.2x) + Zoom Controls */}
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
            disabled={zoomReadout >= MAX_ZOOM}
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
            disabled={zoomReadout <= MIN_ZOOM}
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

      {/* Hover Telemetry Tooltip (Clamped on BOTH top and bottom edges) */}
      {!isMobile && hoverTarget && (hoveredCable || hoveredStation || hoveredFault) && (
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
