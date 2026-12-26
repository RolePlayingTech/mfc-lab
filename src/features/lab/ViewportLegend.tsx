import { memo, useState } from 'react';
import type { TranslationDictionary } from '../../i18n/types.ts';
import type { ReactorPartId } from '../../scene/types.ts';
import type { ReactorTopology } from '../../simulation/types.ts';

interface ViewportLegendProps {
  topology: ReactorTopology;
  membraneMaterialId: string;
  selectedPart: ReactorPartId | null;
  onSelectPart: (part: ReactorPartId) => void;
  t: TranslationDictionary;
}

interface LegendItem {
  part?: ReactorPartId;
  color: string;
  label: string;
}

export const ViewportLegend = memo(function ViewportLegend({
  topology,
  membraneMaterialId,
  selectedPart,
  onSelectPart,
  t,
}: ViewportLegendProps) {
  const [open, setOpen] = useState(false);

  const items: LegendItem[] = [
    { part: 'anodeElectrode', color: '#2d2d2d', label: t.reactorParts.anodeElectrode },
    { part: 'biofilm', color: '#65a30d', label: t.reactorParts.biofilm },
    { part: 'cathodeElectrode', color: '#94a3b8', label: t.reactorParts.cathodeElectrode },
    ...(topology === 'dual-chamber-hcell'
      ? [
          { part: 'cathodeChamber' as const, color: '#38bdf8', label: t.reactorParts.cathodeChamber },
        ]
      : [
          {
            part: 'airCathodeWindow' as const,
            color: '#cbd5e1',
            label: t.reactorParts.airCathodeWindow,
          },
        ]),
    ...(membraneMaterialId !== 'membraneless'
      ? [{ part: 'membrane' as const, color: '#a5b4fc', label: t.reactorParts.membrane }]
      : []),
    { part: 'anodeChamber', color: '#8c6b3f', label: t.reactorParts.anodeChamber },
    { part: 'externalCircuit', color: '#334155', label: t.reactorParts.externalCircuit },
    { part: 'tieRods', color: '#94a3b8', label: t.reactorParts.tieRods },
    { part: 'tubing', color: '#cfc5b4', label: t.reactorParts.tubing },
    { part: 'referenceProbe', color: '#b91c1c', label: t.reactorParts.referenceProbe },
    { color: '#06b6d4', label: t.visualModes.legendElectrons },
    { color: '#ef4444', label: t.visualModes.legendIons },
    { color: '#38bdf8', label: t.visualModes.legendOxygen },
  ];

  return (
    <div className={`viewport-legend${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="legend-toggle"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
      >
        <span>
          {t.visualModes.legend} ({items.length})
        </span>
        <strong>{open ? t.visualModes.hide : t.visualModes.show}</strong>
      </button>

      {open && (
        <ul className="legend-list">
          {items.map((item, idx) => (
            <li key={idx}>
              {item.part ? (
                <button
                  type="button"
                  className={`legend-row ${selectedPart === item.part ? 'selected' : ''}`}
                  aria-pressed={selectedPart === item.part}
                  onClick={() => onSelectPart(item.part!)}
                >
                  <span className="legend-swatch" style={{ background: item.color }} />
                  <span>{item.label}</span>
                </button>
              ) : (
                <div className="legend-row static-row">
                  <span className="legend-swatch round" style={{ background: item.color }} />
                  <span>{item.label}</span>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});
