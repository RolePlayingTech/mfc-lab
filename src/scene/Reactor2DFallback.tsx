import type { KeyboardEvent } from 'react';
import { getGdl } from '../data/catalogs/materials.ts';
import type { TranslationDictionary } from '../i18n/types.ts';
import { resolveElectrodeAreas } from '../simulation/engine.ts';
import type { SimulationConfig, SimulationSnapshot } from '../simulation/types.ts';
import type { ReactorPartId, StudioTheme } from './types.ts';

interface Reactor2DFallbackProps {
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  studioTheme: StudioTheme;
  selectedPart: ReactorPartId | null;
  onSelectPart: (part: ReactorPartId) => void;
  t: TranslationDictionary;
}

export function Reactor2DFallback({
  config,
  snapshot,
  studioTheme,
  selectedPart,
  onSelectPart,
  t,
}: Reactor2DFallbackProps) {
  const isLight = studioTheme === 'light';
  const isAirCathode = config.topology === 'air-cathode-mfc';
  const voltageMv = (snapshot.outputs.voltageV * 1000).toFixed(1);
  const currentMa = (snapshot.outputs.currentA * 1000).toFixed(2);
  const powerDensityMw = (snapshot.outputs.powerDensityWpm2 * 1000).toFixed(1);
  const codMgL = (snapshot.state.codKgPerM3 * 1000).toFixed(0);
  const biofilmWidth = snapshot.biofilmCoverage <= 0 ? 0 : 8 + snapshot.biofilmCoverage * 26;
  const { anodeAreaM2, cathodeAreaM2 } = resolveElectrodeAreas(config);
  const anodeHeight = Math.max(66, Math.min(156, 56 + Math.sqrt(anodeAreaM2 * 10000) * 14));
  const cathodeHeight = Math.max(66, Math.min(156, 56 + Math.sqrt(cathodeAreaM2 * 10000) * 14));
  const anodeThicknessPx = Math.max(
    14,
    Math.min(54, 14 + ((config.anodeThicknessM ?? 0.0064) / 0.03) * 40)
  );
  const anodeRectX =
    config.gapConvention === 'fixed_chamber_depth' ? 162 : Math.max(138, 204 - anodeThicknessPx);
  const anodeRightX = anodeRectX + anodeThicknessPx;
  const anodeY = 205 - anodeHeight * 0.5;
  const cathodeY = 205 - cathodeHeight * 0.5;
  const gdl = getGdl(config.gdlId);
  const gdlShortLabel =
    gdl.architecture === 'rolled-ac-mesh'
      ? 'PTFE/SS'
      : gdl.ptfeDiffusionLayers > 0
        ? `${gdl.ptfeDiffusionLayers} DL PTFE`
        : t.viewport2d.gdlPtfe;

  const strokePrimary = isLight ? '#334155' : '#64748b';
  const textPrimary = isLight ? '#0f172a' : '#e2e8f0';
  const textMuted = isLight ? '#475569' : '#94a3b8';

  const strokeFor = (part: ReactorPartId, fallback: string) =>
    selectedPart === part ? '#0284c7' : fallback;

  const interactiveProps = (part: ReactorPartId) => ({
    className: 'clickable-svg',
    tabIndex: 0,
    role: 'button' as const,
    'aria-label': t.reactorParts[part],
    'aria-pressed': selectedPart === part,
    onClick: () => onSelectPart(part),
    onKeyDown: (e: KeyboardEvent<SVGElement>) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onSelectPart(part);
      }
    },
  });

  return (
    <div
      className={`fallback-2d-container ${isLight ? 'theme-light' : 'theme-dark'}`}
      role="region"
      aria-label={t.research.twoDFallback}
    >
      <svg viewBox="0 0 660 356" className="fallback-2d-svg">
        {/* External Circuit Path */}
        <path
          d={isAirCathode ? 'M 190 120 L 190 52 L 470 52 L 470 120' : 'M 155 125 L 155 52 L 505 52 L 505 125'}
          fill="none"
          stroke={strokeFor('externalCircuit', '#0ea5e9')}
          strokeWidth="4"
          {...interactiveProps('externalCircuit')}
        />
        <rect
          x="252"
          y="28"
          width="156"
          height="46"
          rx="6"
          fill={isLight ? '#ffffff' : '#1e293b'}
          stroke={strokeFor('externalCircuit', '#0284c7')}
          strokeWidth="2"
          {...interactiveProps('externalCircuit')}
        />
        <text x="330" y="47" textAnchor="middle" fill={textPrimary} fontSize="13" fontWeight="700">
          {voltageMv} {t.units.millivolts} · {currentMa} {t.units.milliamperes}
        </text>
        <text x="330" y="65" textAnchor="middle" fill="var(--chart-sky)" fontSize="12" fontWeight="600">
          {powerDensityMw} {t.units.milliwattsPerM2} · e⁻ →
        </text>

        {isAirCathode ? (
          <>
            {/* Single-Chamber Membraneless Air-Cathode MFC */}
            <rect
              x="120"
              y="110"
              width="350"
              height="190"
              rx="10"
              fill={isLight ? '#dbeafe' : '#1f2937'}
              fillOpacity={isLight ? 0.5 : 0.85}
              stroke={strokeFor('anodeChamber', strokePrimary)}
              strokeWidth="2.5"
              {...interactiveProps('anodeChamber')}
            />
            {/* Anode Electrode */}
            <rect
              x={anodeRectX}
              y={anodeY}
              width={anodeThicknessPx}
              height={anodeHeight}
              rx="4"
              fill="#1f2937"
              stroke={strokeFor('anodeElectrode', '#475569')}
              strokeWidth="2"
              {...interactiveProps('anodeElectrode')}
            />
            {/* Biofilm */}
            {biofilmWidth > 0 && (
              <rect
                x={anodeRightX}
                y={anodeY + 6}
                width={biofilmWidth}
                height={Math.max(40, anodeHeight - 12)}
                rx="5"
                fill="#65a30d"
                fillOpacity="0.82"
                stroke={strokeFor('biofilm', '#4d7c0f')}
                strokeWidth="1.5"
                {...interactiveProps('biofilm')}
              />
            )}
            {/* Air-Cathode Catalyst + GDL on right wall */}
            <rect
              x="454"
              y={cathodeY}
              width="26"
              height={cathodeHeight}
              rx="3"
              fill="#64748b"
              stroke={strokeFor('cathodeElectrode', '#334155')}
              strokeWidth="2.5"
              {...interactiveProps('cathodeElectrode')}
            />
            {/* Ambient Air O2 Zone */}
            <rect
              x="488"
              y="128"
              width="104"
              height="154"
              rx="8"
              fill="none"
              stroke="#0284c7"
              strokeDasharray="5 4"
              strokeWidth="1.5"
              {...interactiveProps('airCathodeWindow')}
            />
            <text x="540" y="196" textAnchor="middle" fill="var(--chart-sky)" fontSize="13.5" fontWeight="700">
              {t.viewport2d.ambientOxygen}
            </text>
            <text x="540" y="216" textAnchor="middle" fill={textMuted} fontSize="12">
              {gdlShortLabel}
            </text>
            <text x="330" y="210" textAnchor="middle" fill="var(--chart-red)" fontSize="13" fontWeight="600">
              {t.viewport2d.cationsFlow}
            </text>
            <text x="295" y="328" textAnchor="middle" fill={textPrimary} fontSize="13">
              {t.reactorParts.anodeChamber} ({codMgL} {t.units.mgPerL} {t.units.codShort} ·{' '}
              {(config.electrodeSpacingM * 100).toFixed(1)} {t.units.centimeters})
            </text>
          </>
        ) : (
          <>
            {/* Dual-Chamber H-Cell MFC */}
            <rect
              x="80"
              y="110"
              width="240"
              height="190"
              rx="10"
              fill={isLight ? '#fef3c7' : '#292524'}
              fillOpacity={isLight ? 0.55 : 0.85}
              stroke={strokeFor('anodeChamber', strokePrimary)}
              strokeWidth="2.5"
              {...interactiveProps('anodeChamber')}
            />
            <rect
              x="340"
              y="110"
              width="240"
              height="190"
              rx="10"
              fill={isLight ? '#e0f2fe' : '#0c2738'}
              fillOpacity={isLight ? 0.65 : 0.85}
              stroke={strokeFor('cathodeChamber', strokePrimary)}
              strokeWidth="2.5"
              {...interactiveProps('cathodeChamber')}
            />
            {/* PEM Membrane */}
            <rect
              x="320"
              y="110"
              width="20"
              height="190"
              fill="#a5b4fc"
              stroke={strokeFor('membrane', '#6366f1')}
              strokeWidth="2"
              {...interactiveProps('membrane')}
            />
            {/* Anode */}
            <rect
              x="140"
              y={anodeY}
              width="26"
              height={anodeHeight}
              rx="4"
              fill="#1f2937"
              stroke={strokeFor('anodeElectrode', '#475569')}
              strokeWidth="2"
              {...interactiveProps('anodeElectrode')}
            />
            {/* Biofilm */}
            {biofilmWidth > 0 && (
              <rect
                x="166"
                y={anodeY + 6}
                width={biofilmWidth}
                height={Math.max(40, anodeHeight - 12)}
                rx="5"
                fill="#65a30d"
                fillOpacity="0.82"
                stroke={strokeFor('biofilm', '#4d7c0f')}
                strokeWidth="1.5"
                {...interactiveProps('biofilm')}
              />
            )}
            {/* Cathode */}
            <rect
              x="492"
              y={cathodeY}
              width="26"
              height={cathodeHeight}
              rx="4"
              fill="#64748b"
              stroke={strokeFor('cathodeElectrode', '#334155')}
              strokeWidth="2"
              {...interactiveProps('cathodeElectrode')}
            />
            <text x="330" y="210" textAnchor="middle" fill="var(--chart-red)" fontSize="13" fontWeight="700">
              {t.viewport2d.protonsFlow}
            </text>
            <text x="200" y="328" textAnchor="middle" fill={textPrimary} fontSize="13">
              {t.reactorParts.anodeChamber} ({codMgL} {t.units.mgPerL})
            </text>
            <text x="460" y="328" textAnchor="middle" fill={textPrimary} fontSize="13">
              {t.reactorParts.cathodeChamber} ({t.viewport2d.cathodeOxygenTag})
            </text>
          </>
        )}
      </svg>
    </div>
  );
}
