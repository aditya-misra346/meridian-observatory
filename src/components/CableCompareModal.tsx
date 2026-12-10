import { useEffect, useMemo, useRef } from 'react';
import { X } from 'lucide-react';
import { CABLE_BY_ID, SUBSEA_CABLES } from '../data/cables';
import { calculateFiberRttMs, computeCableLinkBudget } from '../engine/opticalPhysics';
import { BathymetryChart } from './BathymetryChart';

interface CableCompareModalProps {
  cableAId: string | null;
  cableBId: string | null;
  onChangeCableB: (id: string) => void;
  onClose: () => void;
}

export function CableCompareModal({
  cableAId,
  cableBId,
  onChangeCableB,
  onClose,
}: CableCompareModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);

  const cableA = cableAId ? CABLE_BY_ID.get(cableAId) ?? null : null;
  const cableB = cableBId ? CABLE_BY_ID.get(cableBId) ?? null : null;

  const isOpen = cableA !== null && cableB !== null;

  // Strict keyboard focus trap & Escape close
  useEffect(() => {
    if (!isOpen) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    const firstCtrl = dialogRef.current?.querySelector<HTMLElement>('select, button');
    firstCtrl?.focus();

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== 'Tab') return;
      const root = dialogRef.current;
      if (!root) return;
      const focusables = Array.from(
        root.querySelectorAll<HTMLElement>(
          'select, button:not([disabled]), [tabindex]:not([tabindex="-1"])'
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
      } else if (document.activeElement === last || !root.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleKey, true);
    return () => {
      window.removeEventListener('keydown', handleKey, true);
      prevFocus?.focus();
    };
  }, [isOpen, onClose]);

  const metrics = useMemo(() => {
    if (!cableA || !cableB) return null;
    const bA = computeCableLinkBudget(cableA);
    const bB = computeCableLinkBudget(cableB);
    const rttA = calculateFiberRttMs(cableA.lengthKm);
    const rttB = calculateFiberRttMs(cableB.lengthKm);

    const fmtDelta = (val: number, unit: string, decimals = 0) => {
      if (Math.abs(val) < 0.01) return '0';
      const sign = val > 0 ? '+' : '';
      return `${sign}${decimals > 0 ? val.toFixed(decimals) : Math.round(val).toLocaleString()} ${unit}`;
    };

    return [
      {
        label: 'Design Capacity',
        a: `${cableA.designCapacityTbps} Tbps`,
        b: `${cableB.designCapacityTbps} Tbps`,
        delta: fmtDelta(cableA.designCapacityTbps - cableB.designCapacityTbps, 'Tbps'),
      },
      {
        label: 'Spectral Efficiency',
        a: `${bA.perPairTbps} Tbps/FP`,
        b: `${bB.perPairTbps} Tbps/FP`,
        delta: fmtDelta(bA.perPairTbps - bB.perPairTbps, 'Tbps/FP', 1),
      },
      {
        label: 'Fiber Pairs',
        a: `${cableA.fiberPairs} FP`,
        b: `${cableB.fiberPairs} FP`,
        delta: fmtDelta(cableA.fiberPairs - cableB.fiberPairs, 'FP'),
      },
      {
        label: 'Total Length',
        a: `${cableA.lengthKm.toLocaleString()} km`,
        b: `${cableB.lengthKm.toLocaleString()} km`,
        delta: fmtDelta(cableA.lengthKm - cableB.lengthKm, 'km'),
      },
      {
        label: 'Max Seabed Depth',
        a: `-${cableA.maxDepthMeters.toLocaleString()} m`,
        b: `-${cableB.maxDepthMeters.toLocaleString()} m`,
        delta: fmtDelta(cableA.maxDepthMeters - cableB.maxDepthMeters, 'm'),
      },
      {
        label: 'Silica RTT Floor',
        a: `${rttA.toFixed(1)} ms`,
        b: `${rttB.toFixed(1)} ms`,
        delta: fmtDelta(rttA - rttB, 'ms', 1),
      },
      {
        label: 'Data in Flight',
        a: `${bA.dataInFlightTb.toFixed(2)} TB`,
        b: `${bB.dataInFlightTb.toFixed(2)} TB`,
        delta: fmtDelta(bA.dataInFlightTb - bB.dataInFlightTb, 'TB', 2),
      },
      {
        label: 'Passive Glass Loss',
        a: `${bA.passiveGlassLossDb.toLocaleString()} dB`,
        b: `${bB.passiveGlassLossDb.toLocaleString()} dB`,
        delta: fmtDelta(bA.passiveGlassLossDb - bB.passiveGlassLossDb, 'dB'),
      },
      {
        label: 'Est. PFE DC Feed',
        a: `±${bA.estimatedPfeKv} kV`,
        b: `±${bB.estimatedPfeKv} kV`,
        delta: fmtDelta(bA.estimatedPfeKv - bB.estimatedPfeKv, 'kV', 1),
      },
      {
        label: 'RFS Year / Supplier',
        a: `${cableA.rfsYear} · ${cableA.supplier}`,
        b: `${cableB.rfsYear} · ${cableB.supplier}`,
        delta: fmtDelta(cableA.rfsYear - cableB.rfsYear, 'yr'),
      },
    ];
  }, [cableA, cableB]);

  if (!isOpen || !cableA || !cableB || !metrics) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3"
      style={{ backgroundColor: 'rgba(9, 9, 11, 0.72)' }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Subsea cable comparison: ${cableA.name} versus ${cableB.name}`}
    >
      <div
        ref={dialogRef}
        className="w-full max-w-[740px] max-h-[88dvh] border flex flex-col overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-surface-2)',
          borderColor: 'var(--border-strong)',
          borderRadius: 'var(--radius-sm)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="shrink-0 px-4 py-3 border-b flex items-center justify-between gap-3"
          style={{
            backgroundColor: 'var(--bg-surface-1)',
            borderColor: 'var(--border-hairline)',
          }}
        >
          <div className="min-w-0">
            <div className="micro-label">ENGINEERING SPECIFICATION DIFF</div>
            <h2 className="heading-lg mt-0.5 truncate">
              <span style={{ color: 'var(--accent-signal)' }}>{cableA.name}</span>
              <span className="mx-2" style={{ color: 'var(--text-muted)' }}>
                vs
              </span>
              <span>{cableB.name}</span>
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label className="flex items-center gap-2">
              <span className="micro-label hidden sm:inline">COMPARE B</span>
              <select
                value={cableB.id}
                onChange={(e) => onChangeCableB(e.target.value)}
                aria-label="Select second subsea cable to compare"
                className="px-2 border text-[12px]"
                style={{
                  height: '34px',
                  backgroundColor: 'var(--bg-surface-2)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                  borderRadius: 'var(--radius-xs)',
                }}
              >
                {SUBSEA_CABLES.filter((c) => c.id !== cableA.id).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.designCapacityTbps} Tbps)
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close cable comparison"
              className="w-9 h-9 flex items-center justify-center border"
              style={{
                borderColor: 'var(--border-hairline)',
                backgroundColor: 'var(--bg-surface-2)',
                color: 'var(--text-secondary)',
                borderRadius: 'var(--radius-xs)',
              }}
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Scrollable Comparison Body */}
        <div className="flex-1 overflow-y-auto meridian-scroll p-4 flex flex-col gap-4">
          {/* Dual Overlaid Bathymetry Chart */}
          <div>
            <div className="flex items-center justify-between mb-1.5 mono-data text-[10px]">
              <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--accent-signal)' }}>
                <span className="inline-block w-3 h-0.5 bg-[#FF5500]" /> {cableA.name.toUpperCase()} (SOLID)
              </span>
              <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                <span className="inline-block w-3 h-0.5 border-t border-dashed border-[#9494A3]" />{' '}
                {cableB.name.toUpperCase()} (DASHED)
              </span>
            </div>
            <BathymetryChart
              points={cableA.bathymetry}
              totalLengthKm={cableA.lengthKm}
              maxDepthMeters={cableA.maxDepthMeters}
              comparePoints={cableB.bathymetry}
              compareLengthKm={cableB.lengthKm}
              compareMaxDepthMeters={cableB.maxDepthMeters}
              compareLabel={cableB.name}
            />
          </div>

          {/* Specification Matrix Table */}
          <div
            className="border overflow-x-auto"
            style={{ borderColor: 'var(--border-hairline)', borderRadius: 'var(--radius-xs)' }}
          >
            <table className="w-full border-collapse text-left">
              <thead
                className="border-b"
                style={{
                  backgroundColor: 'var(--bg-surface-1)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <tr>
                  <th className="px-3 py-2 micro-label">PARAMETER</th>
                  <th className="px-3 py-2 micro-label" style={{ color: 'var(--accent-signal)' }}>
                    {cableA.name.toUpperCase()}
                  </th>
                  <th className="px-3 py-2 micro-label" style={{ color: 'var(--text-primary)' }}>
                    {cableB.name.toUpperCase()}
                  </th>
                  <th className="px-3 py-2 micro-label text-right">DELTA (A − B)</th>
                </tr>
              </thead>
              <tbody
                className="divide-y"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                {metrics.map((row) => (
                  <tr key={row.label} style={{ borderColor: 'var(--border-hairline)' }}>
                    <td className="px-3 py-2 text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      {row.label}
                    </td>
                    <td className="px-3 py-2 mono-data text-[12px]" style={{ color: 'var(--text-primary)' }}>
                      {row.a}
                    </td>
                    <td className="px-3 py-2 mono-data text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      {row.b}
                    </td>
                    <td className="px-3 py-2 mono-data text-[11px] text-right" style={{ color: 'var(--text-muted)' }}>
                      {row.delta}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
