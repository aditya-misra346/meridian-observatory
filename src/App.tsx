import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { SUBSEA_CABLES, CABLE_BY_ID } from './data/cables';
import { STATION_BY_ID } from './data/stations';
import type { AppView, AtlasFilter, DossierSelection, FaultEvent } from './data/types';
import { computeOpticalPath } from './engine/opticalPhysics';
import { useViewport } from './hooks/useViewport';
import { CommandPalette } from './components/CommandPalette';
import { DossierDrawer } from './components/DossierDrawer';
import { FaultLedger } from './components/FaultLedger';
import { LatencySimulator } from './components/LatencySimulator';
import { SideRail } from './components/SideRail';
import { SubseaCanvas, type CameraTargetRequest } from './components/SubseaCanvas';
import { TopTelemetryBar } from './components/TopTelemetryBar';

export function App() {
  const viewport = useViewport();

  const [activeView, setActiveView] = useState<AppView>('atlas');
  const [atlasFilter, setAtlasFilter] = useState<AtlasFilter>('ALL');
  const [selection, setSelection] = useState<DossierSelection>(null);
  const [focusedFault, setFocusedFault] = useState<FaultEvent | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // Optical Path Simulator state (default: Mumbai <-> Frankfurt)
  const [originId, setOriginId] = useState<string>('bom');
  const [destinationId, setDestinationId] = useState<string>('fra');
  const [avoidFaulted, setAvoidFaulted] = useState<boolean>(false);

  // Camera flight requests
  const cameraReqSeq = useRef(0);
  const [cameraRequest, setCameraRequest] = useState<CameraTargetRequest | null>(null);

  const issueCameraRequest = useCallback(
    (req: Omit<CameraTargetRequest, 'id'>) => {
      cameraReqSeq.current += 1;
      setCameraRequest({ ...req, id: cameraReqSeq.current });
    },
    []
  );

  // Compute simulated optical path whenever simulator view is active
  const simulatedPath = useMemo(() => {
    if (activeView !== 'simulator') return null;
    return computeOpticalPath(originId, destinationId, avoidFaulted);
  }, [activeView, originId, destinationId, avoidFaulted]);

  const handleFocusCable = useCallback(
    (cableId: string) => {
      const cable = CABLE_BY_ID.get(cableId);
      if (!cable) return;
      issueCameraRequest({ kind: 'bounds', waypoints: cable.waypoints });
    },
    [issueCameraRequest]
  );

  const handleFocusStation = useCallback(
    (stationId: string) => {
      const st = STATION_BY_ID.get(stationId);
      if (!st) return;
      issueCameraRequest({ kind: 'point', lonLat: st.coordinates, zoom: 3.4 });
    },
    [issueCameraRequest]
  );

  const handleInspectCable = useCallback(
    (cableId: string) => {
      if (activeView === 'ledger') {
        setActiveView('atlas');
      }
      setFocusedFault(null);
      setSelection({ type: 'cable', id: cableId });
      handleFocusCable(cableId);
    },
    [activeView, handleFocusCable]
  );

  const handleInspectStation = useCallback(
    (stationId: string) => {
      if (activeView === 'ledger') {
        setActiveView('atlas');
      }
      setFocusedFault(null);
      setSelection({ type: 'station', id: stationId });
      handleFocusStation(stationId);
    },
    [activeView, handleFocusStation]
  );

  const handleLocateFault = useCallback(
    (fault: FaultEvent) => {
      setActiveView('atlas');
      setAtlasFilter('ALL');
      setFocusedFault(fault);
      setSelection({ type: 'cable', id: fault.cableId });
      issueCameraRequest({ kind: 'point', lonLat: fault.coordinates, zoom: 4.4 });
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
    },
    [destinationId]
  );

  const handleSwapHubs = useCallback(() => {
    setOriginId(destinationId);
    setDestinationId(originId);
  }, [originId, destinationId]);

  // Reframe map smoothly when simulated route changes in simulator view
  useEffect(() => {
    if (activeView !== 'simulator' || !simulatedPath) return;
    const allPoints = simulatedPath.routeWaypoints.flat();
    if (allPoints.length > 0) {
      issueCameraRequest({ kind: 'bounds', waypoints: allPoints });
    }
  }, [activeView, simulatedPath, issueCameraRequest]);

  // Global keyboard navigation (⌘K / Ctrl+K, Esc, 1/2/3, ?, ArrowLeft/ArrowRight)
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
      } else if (e.key === '2') {
        setActiveView('simulator');
      } else if (e.key === '3') {
        setActiveView('ledger');
      } else if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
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
  }, [commandOpen, shortcutsOpen, selection, focusedFault, handleFocusCable]);

  const showCanvas = activeView === 'atlas' || activeView === 'simulator';

  return (
    <div
      className="h-[100dvh] w-screen overflow-hidden flex flex-col"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
    >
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
            onViewChange={setActiveView}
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
          {/* Simulator Panel (Side panel on Desktop/Tablet, bottom section on Mobile) */}
          {activeView === 'simulator' && !viewport.isMobile && (
            <LatencySimulator
              originId={originId}
              destinationId={destinationId}
              avoidFaulted={avoidFaulted}
              onChangeOrigin={setOriginId}
              onChangeDestination={setDestinationId}
              onSwap={handleSwapHubs}
              onToggleAvoidFaulted={() => setAvoidFaulted((prev) => !prev)}
              result={simulatedPath}
              onInspectCable={handleInspectCable}
              onInspectStation={handleInspectStation}
              onClose={() => setActiveView('atlas')}
              breakpoint={viewport.breakpoint}
            />
          )}

          {/* Subsea Vector Canvas */}
          {showCanvas && (
            <div
              className={
                viewport.isMobile && activeView === 'simulator'
                  ? 'w-full h-[36%] shrink-0 border-b'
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
                focusedFault={focusedFault}
                onClearFaultFocus={() => setFocusedFault(null)}
                cameraRequest={cameraRequest}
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
                onChangeOrigin={setOriginId}
                onChangeDestination={setDestinationId}
                onSwap={handleSwapHubs}
                onToggleAvoidFaulted={() => setAvoidFaulted((prev) => !prev)}
                result={simulatedPath}
                onInspectCable={handleInspectCable}
                onInspectStation={handleInspectStation}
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
            if (view === 'ledger') setSelection(null);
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
            className="w-full max-w-[400px] border"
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
