import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { geoGraticule, geoPath, type GeoPermissibleObjects } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import land110mRaw from 'world-atlas/land-110m.json';
import { Crosshair, Minus, Plus } from 'lucide-react';
import { SUBSEA_CABLES, CABLE_BY_ID } from '../data/cables';
import { LANDING_STATIONS, STATION_BY_ID } from '../data/stations';
import type { AtlasFilter, DossierSelection, FaultEvent } from '../data/types';
import type { OpticalPathResult } from '../engine/opticalPhysics';
import {
  INITIAL_TRANSFORM,
  MAX_ZOOM,
  MIN_ZOOM,
  buildGeodesicChains,
  clampTransform,
  computeBoundsTransform,
  computeFlyToTransform,
  createBaseProjection,
  formatCoordinates,
  projectChainsToScreen,
  projectToScreen,
  screenToGeo,
  zoomAtPoint,
  type CameraTransform,
} from '../engine/projection';
import {
  buildProjectedCableGeometry,
  hitTestCables,
  hitTestStations,
  type ProjectedCableGeometry,
  type ProjectedStationNode,
} from '../engine/hitTest';

export interface CameraTargetRequest {
  id: number;
  kind: 'point' | 'bounds' | 'reset';
  lonLat?: [number, number];
  zoom?: number;
  waypoints?: [number, number][];
}

interface SubseaCanvasProps {
  selection: DossierSelection;
  onSelect: (selection: DossierSelection) => void;
  atlasFilter: AtlasFilter;
  onFilterChange: (filter: AtlasFilter) => void;
  simulatedPath: OpticalPathResult | null;
  focusedFault: FaultEvent | null;
  onClearFaultFocus: () => void;
  cameraRequest: CameraTargetRequest | null;
  isMobile: boolean;
  isTablet: boolean;
  prefersReducedMotion: boolean;
}

// Convert 110m land topology once at module initialization
const LAND_110M_GEO: GeoPermissibleObjects = feature(
  land110mRaw as unknown as Topology<{ land: GeometryCollection }>,
  (land110mRaw as unknown as Topology<{ land: GeometryCollection }>).objects.land
) as unknown as GeoPermissibleObjects;

const GRATICULE_15 = geoGraticule().step([15, 15])();

// Precompute geodesic polyline chains for every cable once at module load
const CABLE_CHAINS = new Map<string, [number, number][][]>(
  SUBSEA_CABLES.map((cable) => [cable.id, buildGeodesicChains(cable.waypoints, 4)])
);

interface HoverTarget {
  type: 'cable' | 'station';
  id: string;
  x: number;
  y: number;
}

export function SubseaCanvas({
  selection,
  onSelect,
  atlasFilter,
  onFilterChange,
  simulatedPath,
  focusedFault,
  onClearFaultFocus,
  cameraRequest,
  isMobile,
  isTablet,
  prefersReducedMotion,
}: SubseaCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 1200,
    height: 760,
  });
  const [zoomReadout, setZoomReadout] = useState(1.0);
  const [cursorCoords, setCursorCoords] = useState<[number, number] | null>(null);
  const [hoverTarget, setHoverTarget] = useState<HoverTarget | null>(null);
  const [land50mGeo, setLand50mGeo] = useState<GeoPermissibleObjects | null>(null);

  // Mutable animation & interaction state kept in refs to avoid React re-renders during 60fps gestures
  const transformRef = useRef<CameraTransform>(INITIAL_TRANSFORM);
  const flyTargetRef = useRef<{
    start: CameraTransform;
    end: CameraTransform;
    startTime: number;
    durationMs: number;
  } | null>(null);
  const isInteractingRef = useRef(false);
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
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

  const hoveredCableRef = useRef<string | null>(null);
  const hoveredStationRef = useRef<string | null>(null);
  const projectedCablesRef = useRef<ProjectedCableGeometry[]>([]);
  const projectedStationsRef = useRef<ProjectedStationNode[]>([]);
  const rafIdRef = useRef<number | null>(null);
  const loading50mRef = useRef(false);

  const projection = useMemo(
    () => createBaseProjection(size.width, size.height),
    [size.width, size.height]
  );

  // Precompute geodesic chains for active simulated path
  const simulatedChains = useMemo(() => {
    if (!simulatedPath) return [];
    const out: [number, number][][] = [];
    for (const seg of simulatedPath.routeWaypoints) {
      const chains = buildGeodesicChains(seg, 5);
      for (const c of chains) out.push(c);
    }
    return out;
  }, [simulatedPath]);

  const visibleCables = useMemo(() => {
    if (atlasFilter === 'ALL') return SUBSEA_CABLES;
    if (atlasFilter === 'ACTIVE') {
      return SUBSEA_CABLES.filter((c) => c.status === 'ACTIVE');
    }
    return SUBSEA_CABLES.filter((c) => c.status === 'FAULT' || c.status === 'DEGRADED');
  }, [atlasFilter]);

  // Lazy-load 50m high-resolution landmasses once user zooms past 2.0x
  const maybeLoad50mLand = useCallback(
    (k: number) => {
      if (k >= 2.0 && !land50mGeo && !loading50mRef.current) {
        loading50mRef.current = true;
        void import('world-atlas/land-50m.json')
          .then((mod) => {
            const topo = (mod.default ?? mod) as unknown as Topology<{
              land: GeometryCollection;
            }>;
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

  // Re-clamp transform when viewport resizes
  useEffect(() => {
    transformRef.current = clampTransform(transformRef.current, size.width, size.height);
  }, [size.width, size.height]);

  // Determine whether continuous pulse animation is required
  const hasAnimatedOverlay = Boolean(
    !prefersReducedMotion &&
      (selection?.type === 'cable' ||
        simulatedPath !== null ||
        focusedFault !== null)
  );

  const renderFrameRef = useRef<(timestamp: number) => void>(() => {});

  const requestDraw = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = requestAnimationFrame((ts) => {
      rafIdRef.current = null;
      renderFrameRef.current(ts);
    });
  }, []);

  // Main Canvas draw routine
  useEffect(() => {
    const drawFrame = (timestamp: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Advance active fly-to camera animation
      let animatingCamera = false;
      const fly = flyTargetRef.current;
      if (fly) {
        const rawT = Math.min(1, (timestamp - fly.startTime) / fly.durationMs);
        // Deceleration curve cubic-bezier(0.16, 1, 0.3, 1) approximation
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
          setZoomReadout(Number(transformRef.current.k.toFixed(1)));
        }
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

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 1. Ocean Floor
      ctx.fillStyle = '#09090B';
      ctx.fillRect(0, 0, size.width, size.height);

      // 2. Transformed Map Base Layer (Graticule + Landmasses)
      ctx.save();
      ctx.translate(t.tx, t.ty);
      ctx.scale(t.k, t.k);

      const pathGen = geoPath(projection, ctx);

      // Sphere border
      ctx.beginPath();
      pathGen({ type: 'Sphere' });
      ctx.strokeStyle = '#18181F';
      ctx.lineWidth = 1 / t.k;
      ctx.stroke();

      // 15° Graticule Grid
      ctx.beginPath();
      pathGen(GRATICULE_15);
      ctx.strokeStyle = '#131318';
      ctx.lineWidth = 1 / t.k;
      ctx.stroke();

      // Landmasses (LOD switch 110m -> 50m at k >= 2.0)
      const activeLand = t.k >= 2.0 && land50mGeo ? land50mGeo : LAND_110M_GEO;
      ctx.beginPath();
      pathGen(activeLand);
      ctx.fillStyle = '#111114';
      ctx.fill();
      ctx.strokeStyle = '#222228';
      ctx.lineWidth = 1 / t.k;
      ctx.stroke();

      ctx.restore();

      // 3. Project & Render Subsea Cables in Screen Space (crisp pixel line widths)
      const selectedCableId = selection?.type === 'cable' ? selection.id : null;
      const selectedStationId = selection?.type === 'station' ? selection.id : null;
      const selectedStation = selectedStationId ? STATION_BY_ID.get(selectedStationId) : null;
      const stationConnectedSet = new Set(selectedStation?.connectedCableIds ?? []);
      const simulatedCableSet = new Set(simulatedPath?.highlightedCableIds ?? []);

      const nextProjectedCables: ProjectedCableGeometry[] = [];
      let selectedChainsToDraw: [number, number][][] | null = null;

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (const cable of visibleCables) {
        const rawChains = CABLE_CHAINS.get(cable.id);
        if (!rawChains) continue;
        const screenChains = projectChainsToScreen(projection, t, rawChains, size.width, stride);
        nextProjectedCables.push(buildProjectedCableGeometry(cable.id, screenChains));

        const isSelected = cable.id === selectedCableId;
        const isHovered = cable.id === hoveredCableRef.current;
        const isStationLinked = stationConnectedSet.has(cable.id);
        const isInSim = simulatedCableSet.has(cable.id);

        if (isSelected) {
          selectedChainsToDraw = screenChains;
          continue;
        }

        ctx.beginPath();
        for (const chain of screenChains) {
          const first = chain[0];
          if (!first) continue;
          ctx.moveTo(first[0], first[1]);
          for (let i = 1; i < chain.length; i++) {
            const pt = chain[i];
            if (pt) ctx.lineTo(pt[0], pt[1]);
          }
        }

        if (isStationLinked) {
          ctx.strokeStyle = 'rgba(255, 85, 0, 0.72)';
          ctx.lineWidth = 1.85;
        } else if (isHovered) {
          ctx.strokeStyle = '#6E6E80';
          ctx.lineWidth = 1.85;
        } else if (isInSim) {
          ctx.strokeStyle = 'rgba(255, 85, 0, 0.35)';
          ctx.lineWidth = 1.5;
        } else if (cable.status === 'FAULT') {
          ctx.strokeStyle = 'rgba(239, 68, 68, 0.65)';
          ctx.lineWidth = 1.5;
        } else if (cable.status === 'DEGRADED') {
          ctx.strokeStyle = 'rgba(234, 179, 8, 0.45)';
          ctx.lineWidth = 1.35;
        } else if (cable.status === 'PLANNED') {
          ctx.strokeStyle = 'rgba(99, 102, 241, 0.48)';
          ctx.lineWidth = 1.25;
          ctx.setLineDash([4, 4]);
        } else {
          ctx.strokeStyle = '#2D2D38';
          ctx.lineWidth = 1.25;
        }

        ctx.stroke();
        ctx.setLineDash([]);
      }

      projectedCablesRef.current = nextProjectedCables;

      // 4. Render Active Simulated Optical Path (#FF5500 + directional pulse)
      if (simulatedPath && simulatedChains.length > 0) {
        const screenSimChains = projectChainsToScreen(
          projection,
          t,
          simulatedChains,
          size.width,
          stride
        );
        ctx.beginPath();
        for (const chain of screenSimChains) {
          const first = chain[0];
          if (!first) continue;
          ctx.moveTo(first[0], first[1]);
          for (let i = 1; i < chain.length; i++) {
            const pt = chain[i];
            if (pt) ctx.lineTo(pt[0], pt[1]);
          }
        }
        ctx.strokeStyle = '#FF5500';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        if (!prefersReducedMotion) {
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

      // 5. Render Selected Cable on Top (#FF5500 + directional optical pulse)
      if (selectedChainsToDraw && selectedChainsToDraw.length > 0) {
        ctx.beginPath();
        for (const chain of selectedChainsToDraw) {
          const first = chain[0];
          if (!first) continue;
          ctx.moveTo(first[0], first[1]);
          for (let i = 1; i < chain.length; i++) {
            const pt = chain[i];
            if (pt) ctx.lineTo(pt[0], pt[1]);
          }
        }
        ctx.strokeStyle = '#FF5500';
        ctx.lineWidth = 2.5;
        ctx.stroke();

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

      // 6. Render Landing Station Nodes & Zoom-Dependent Decluttered Labels
      const selectedCable = selectedCableId ? CABLE_BY_ID.get(selectedCableId) : null;
      const activeCableStations = new Set(selectedCable?.landingStationIds ?? []);
      const simStationSet = new Set(simulatedPath?.transitStationIds ?? []);
      const simEndpointSet = new Set(
        simulatedPath ? [simulatedPath.originId, simulatedPath.destinationId] : []
      );

      const nextProjectedStations: ProjectedStationNode[] = [];
      const labelCandidates: Array<{
        text: string;
        x: number;
        y: number;
        priority: number;
        active: boolean;
      }> = [];

      for (const station of LANDING_STATIONS) {
        const pt = projectToScreen(projection, t, station.coordinates);
        if (!pt) continue;
        const [sx, sy] = pt;
        if (sx < -20 || sx > size.width + 20 || sy < -20 || sy > size.height + 20) {
          continue;
        }

        nextProjectedStations.push({
          stationId: station.id,
          x: sx,
          y: sy,
          isExchangeHub: station.isExchangeHub,
        });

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

        // Priority scoring for decluttered station labels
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

      projectedStationsRef.current = nextProjectedStations;

      // Greedy screen-space AABB collision decluttering for labels
      labelCandidates.sort((a, b) => b.priority - a.priority);
      const placedBoxes: Array<[number, number, number, number]> = [];
      ctx.font = '500 9.5px "JetBrains Mono Variable", "JetBrains Mono", monospace';
      ctx.textBaseline = 'middle';

      for (const lbl of labelCandidates) {
        const textW = ctx.measureText(lbl.text).width;
        const padX = 4;
        const padY = 2;
        const lx = lbl.x + 7;
        const ly = lbl.y;
        const box: [number, number, number, number] = [
          lx - padX,
          ly - 6 - padY,
          lx + textW + padX,
          ly + 6 + padY,
        ];

        // Keep labels inside viewport bounds
        if (box[2] > size.width - 8 || box[1] < 8 || box[3] > size.height - 8) {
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

      // 7. Focused Fault Reticle (#EF4444)
      if (focusedFault) {
        const fp = projectToScreen(projection, t, focusedFault.coordinates);
        if (fp) {
          const [fx, fy] = fp;
          const phase = prefersReducedMotion ? 0.35 : (timestamp % 1400) / 1400;
          const ringR = 8 + phase * 20;
          const ringAlpha = prefersReducedMotion ? 0.7 : (1 - phase) * 0.85;

          // Pulsing target ring
          ctx.beginPath();
          ctx.arc(fx, fy, ringR, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(239, 68, 68, ${ringAlpha.toFixed(3)})`;
          ctx.lineWidth = 1.25;
          ctx.stroke();

          // Precision reticle crosshairs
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

          // Callout tag
          const tag = `${focusedFault.cableName.toUpperCase()} // ${focusedFault.cause}`;
          ctx.font = '500 10px "JetBrains Mono Variable", "JetBrains Mono", monospace';
          const tw = ctx.measureText(tag).width;
          const bx = Math.min(size.width - tw - 20, Math.max(10, fx + 14));
          const by = Math.max(14, fy - 22);
          ctx.fillStyle = '#111114';
          ctx.fillRect(bx, by, tw + 12, 20);
          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = 1;
          ctx.strokeRect(bx + 0.5, by + 0.5, tw + 11, 19);
          ctx.fillStyle = '#F2F2F5';
          ctx.fillText(tag, bx + 6, by + 10);
        }
      }

      ctx.restore();

      // Continue rAF loop ONLY if animating camera or pulse is active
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
    visibleCables,
    selection,
    simulatedPath,
    simulatedChains,
    focusedFault,
    land50mGeo,
    isMobile,
    prefersReducedMotion,
    hasAnimatedOverlay,
    maybeLoad50mLand,
    requestDraw,
  ]);

  // Trigger camera fly-to requests from parent (Command Palette, Fault Locate, Simulator)
  useEffect(() => {
    if (!cameraRequest) return;

    let target: CameraTransform = INITIAL_TRANSFORM;
    if (cameraRequest.kind === 'point' && cameraRequest.lonLat) {
      target = computeFlyToTransform(
        projection,
        cameraRequest.lonLat,
        cameraRequest.zoom ?? 3.6,
        size.width,
        size.height
      );
    } else if (cameraRequest.kind === 'bounds' && cameraRequest.waypoints) {
      target = computeBoundsTransform(
        projection,
        cameraRequest.waypoints,
        size.width,
        size.height
      );
    } else {
      target = INITIAL_TRANSFORM;
    }

    if (prefersReducedMotion) {
      transformRef.current = target;
      flyTargetRef.current = null;
      setZoomReadout(Number(target.k.toFixed(1)));
      maybeLoad50mLand(target.k);
      requestDraw();
      return;
    }

    flyTargetRef.current = {
      start: { ...transformRef.current },
      end: target,
      startTime: performance.now(),
      durationMs: 360,
    };
    requestDraw();
  }, [cameraRequest, projection, size.width, size.height, prefersReducedMotion, maybeLoad50mLand, requestDraw]);

  // Non-passive wheel zoom toward cursor
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      flyTargetRef.current = null;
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
      setZoomReadout(Number(next.k.toFixed(1)));
      maybeLoad50mLand(next.k);
      requestDraw();
    };

    canvas.addEventListener('wheel', handleWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', handleWheel);
  }, [size.width, size.height, maybeLoad50mLand, requestDraw]);

  // Pointer & Touch gesture handlers
  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    flyTargetRef.current = null;
    isInteractingRef.current = true;
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    // Update live coordinates HUD
    const geo = screenToGeo(projection, transformRef.current, px, py);
    setCursorCoords(geo);

    if (dragStateRef.current.active) {
      const dx = e.clientX - dragStateRef.current.lastX;
      const dy = e.clientY - dragStateRef.current.lastY;
      dragStateRef.current.lastX = e.clientX;
      dragStateRef.current.lastY = e.clientY;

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

    // Spatial hit-testing for hover state (stations prioritized over cables)
    const stId = hitTestStations(px, py, projectedStationsRef.current, 10);
    if (stId) {
      const changed = hoveredStationRef.current !== stId || hoveredCableRef.current !== null;
      hoveredStationRef.current = stId;
      hoveredCableRef.current = null;
      setHoverTarget({ type: 'station', id: stId, x: px, y: py });
      if (changed) requestDraw();
      return;
    }

    const cbId = hitTestCables(px, py, projectedCablesRef.current, 9);
    if (cbId) {
      const changed = hoveredCableRef.current !== cbId || hoveredStationRef.current !== null;
      hoveredCableRef.current = cbId;
      hoveredStationRef.current = null;
      setHoverTarget({ type: 'cable', id: cbId, x: px, y: py });
      if (changed) requestDraw();
      return;
    }

    if (hoveredCableRef.current !== null || hoveredStationRef.current !== null) {
      hoveredCableRef.current = null;
      hoveredStationRef.current = null;
      setHoverTarget(null);
      requestDraw();
    }
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const wasDragging = dragStateRef.current.active;
    const moved = dragStateRef.current.moved;
    dragStateRef.current.active = false;
    isInteractingRef.current = false;

    if (wasDragging && !moved) {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;

      const stId = hitTestStations(px, py, projectedStationsRef.current, 11);
      if (stId) {
        onSelect({ type: 'station', id: stId });
        return;
      }

      const cbId = hitTestCables(px, py, projectedCablesRef.current, 10);
      if (cbId) {
        onSelect({ type: 'cable', id: cbId });
        return;
      }

      // Clicking open ocean clears focused fault reticle
      if (focusedFault) {
        onClearFaultFocus();
      }
    }
  };

  const handleMouseLeave = () => {
    dragStateRef.current.active = false;
    isInteractingRef.current = false;
    setCursorCoords(null);
    if (hoveredCableRef.current !== null || hoveredStationRef.current !== null) {
      hoveredCableRef.current = null;
      hoveredStationRef.current = null;
      setHoverTarget(null);
      requestDraw();
    }
  };

  // Touch pan & two-finger pinch zoom
  const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    flyTargetRef.current = null;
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
      setZoomReadout(Number(zoomed.k.toFixed(1)));
      maybeLoad50mLand(zoomed.k);
      requestDraw();
      return;
    }

    if (e.touches.length === 1 && dragStateRef.current.active) {
      const t0 = e.touches[0];
      if (!t0) return;
      const dx = t0.clientX - dragStateRef.current.lastX;
      const dy = t0.clientY - dragStateRef.current.lastY;
      dragStateRef.current.lastX = t0.clientX;
      dragStateRef.current.lastY = t0.clientY;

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
    const wasTap = dragStateRef.current.active && !dragStateRef.current.moved && !pinchStateRef.current.active;
    const tapX = dragStateRef.current.startX;
    const tapY = dragStateRef.current.startY;

    if (e.touches.length === 0) {
      dragStateRef.current.active = false;
      pinchStateRef.current.active = false;
      isInteractingRef.current = false;
      requestDraw(); // Redraw full vertex density after touch interaction ends
    }

    if (wasTap) {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const px = tapX - rect.left;
      const py = tapY - rect.top;

      const stId = hitTestStations(px, py, projectedStationsRef.current, 20);
      if (stId) {
        onSelect({ type: 'station', id: stId });
        return;
      }
      const cbId = hitTestCables(px, py, projectedCablesRef.current, 18);
      if (cbId) {
        onSelect({ type: 'cable', id: cbId });
      }
    }
  };

  const stepZoom = (deltaFactor: number) => {
    flyTargetRef.current = null;
    const next = zoomAtPoint(
      transformRef.current,
      transformRef.current.k * deltaFactor,
      size.width * 0.5,
      size.height * 0.5,
      size.width,
      size.height
    );
    transformRef.current = next;
    setZoomReadout(Number(next.k.toFixed(1)));
    maybeLoad50mLand(next.k);
    requestDraw();
  };

  const handleFitAll = () => {
    if (prefersReducedMotion) {
      transformRef.current = INITIAL_TRANSFORM;
      setZoomReadout(1.0);
      requestDraw();
      return;
    }
    flyTargetRef.current = {
      start: { ...transformRef.current },
      end: INITIAL_TRANSFORM,
      startTime: performance.now(),
      durationMs: 280,
    };
    requestDraw();
  };

  const hoveredCable = hoverTarget?.type === 'cable' ? CABLE_BY_ID.get(hoverTarget.id) : null;
  const hoveredStation =
    hoverTarget?.type === 'station' ? STATION_BY_ID.get(hoverTarget.id) : null;

  const touchButtonSize = isMobile || isTablet ? 'w-[44px] h-[44px]' : 'w-8 h-8';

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
        style={{
          cursor: dragStateRef.current.active
            ? 'grabbing'
            : hoverTarget
              ? 'pointer'
              : 'grab',
        }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseLeave}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      />

      {/* Top-Left Filter HUD */}
      <div
        className="absolute top-3 left-3 flex items-center gap-1 p-1 border"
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
            { key: 'FAULT_DEGRADED', label: 'FAULT / DEGRADED' },
          ] as const
        ).map((item) => {
          const active = atlasFilter === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onFilterChange(item.key)}
              aria-pressed={active}
              className="mono-data text-[11px] px-2.5 tracking-wider uppercase transition-colors"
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

      {/* Focused Fault Banner Pill */}
      {focusedFault && (
        <div
          className="absolute top-3 right-3 flex items-center gap-2 px-2.5 py-1.5 border"
          style={{
            backgroundColor: 'var(--bg-surface-1)',
            borderColor: 'var(--status-fault)',
            borderRadius: 'var(--radius-xs)',
          }}
        >
          <span
            className="inline-block w-1.5 h-1.5 rounded-full"
            style={{ backgroundColor: 'var(--status-fault)' }}
          />
          <span className="mono-data text-[11px]" style={{ color: 'var(--text-primary)' }}>
            RETICLE LOCKED: {focusedFault.cableName}
          </span>
          <button
            type="button"
            onClick={onClearFaultFocus}
            className="mono-data text-[11px] px-1.5 py-0.5 border"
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

      {/* Bottom-Left Coordinates & Scale Telemetry HUD */}
      <div
        className="absolute bottom-3 left-3 flex flex-wrap items-center gap-3 px-2.5 py-1.5 border pointer-events-none"
        style={{
          backgroundColor: 'var(--bg-surface-1)',
          borderColor: 'var(--border-hairline)',
          borderRadius: 'var(--radius-xs)',
        }}
      >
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
        <div className="flex items-center gap-1.5">
          <span className="micro-label">MAG</span>
          <span className="mono-data text-[11px]" style={{ color: 'var(--text-primary)' }}>
            {zoomReadout.toFixed(1)}x
          </span>
        </div>
        {!isMobile && (
          <>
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
          </>
        )}
      </div>

      {/* Bottom-Right Zoom & Reset Controls */}
      <div
        className="absolute bottom-3 right-3 flex items-center gap-1 p-1 border"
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

      {/* Hover Telemetry Tooltip (Desktop) */}
      {!isMobile && hoverTarget && (hoveredCable || hoveredStation) && (
        <div
          className="absolute pointer-events-none z-20 px-2.5 py-2 border"
          style={{
            left: Math.min(hoverTarget.x + 14, size.width - 230),
            top: Math.max(12, hoverTarget.y - 12),
            width: '216px',
            backgroundColor: 'var(--bg-surface-1)',
            borderColor: 'var(--border-strong)',
            borderRadius: 'var(--radius-xs)',
          }}
        >
          {hoveredCable ? (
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

      {/* Accessible Screen-Reader Fallback Table for Map Selection */}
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
