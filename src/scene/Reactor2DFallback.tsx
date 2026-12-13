import type { KeyboardEvent } from 'react';
import { getAnodeMaterial, getGdl, getMembraneMaterial } from '../data/catalogs/materials.ts';
import type { TranslationDictionary } from '../i18n/types.ts';
import { resolveElectrodeAreas, resolveMembraneSeparator } from '../simulation/engine.ts';
import { separatorSchematicThickness } from './separatorSchematic.ts';
import type { SimulationConfig, SimulationSnapshot } from '../simulation/types.ts';
import { extractL2FieldMeta, sampleScientificColormap } from './overlays/l2Colormaps.ts';
import type { ReactorPartId, StudioTheme } from './types.ts';

interface Reactor2DFallbackProps {
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  studioTheme: StudioTheme;
  selectedPart: ReactorPartId | null;
  onSelectPart: (part: ReactorPartId) => void;
  t: TranslationDictionary;
}

function resolve2DAnodePatternId(materialId: string, structureClass: string): string {
  if (materialId === 'stainless-mesh') return 'url(#pat-2d-mesh)';
  if (structureClass === 'brush' || materialId === 'graphite-brush') return 'url(#pat-2d-brush)';
  if (structureClass === 'cloth') return 'url(#pat-2d-cloth)';
  if (structureClass === 'felt' || structureClass === 'paper') return 'url(#pat-2d-felt)';
  if (structureClass === 'foam') return 'url(#pat-2d-foam)';
  if (structureClass === 'granular') return 'url(#pat-2d-granular)';
  return 'url(#pat-2d-planar)';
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
  const biofilmWidth =
    snapshot.biofilmCoverage <= 0
      ? 0
      : Math.max(7, Math.min(28, 6 + (snapshot.biofilmThicknessUm / 100) * 14 + snapshot.biofilmCoverage * 8));
  const { anodeAreaM2, cathodeAreaM2 } = resolveElectrodeAreas(config);
  const anodeHeight = Math.max(66, Math.min(156, 56 + Math.sqrt(anodeAreaM2 * 10000) * 14));
  const cathodeHeight = Math.max(66, Math.min(156, 56 + Math.sqrt(cathodeAreaM2 * 10000) * 14));
  const anodeThicknessMm = (config.anodeThicknessM ?? 0.0064) * 1000;
  const anodeThicknessPx = Math.max(
    14,
    Math.min(54, 14 + ((config.anodeThicknessM ?? 0.0064) / 0.03) * 40)
  );
  const anodeRectX =
    config.gapConvention === 'fixed_chamber_depth' ? 162 : Math.max(138, 204 - anodeThicknessPx);
  const anodeRightX = anodeRectX + anodeThicknessPx;
  const anodeY = 205 - anodeHeight * 0.5;
  const cathodeY = 205 - cathodeHeight * 0.5;
  const anodeMat = getAnodeMaterial(config.anodeMaterialId);
  const anodeFillPattern = resolve2DAnodePatternId(anodeMat.id, anodeMat.structureClass);

  const gdl = getGdl(config.gdlId);
  const membrane = getMembraneMaterial(config.membraneMaterialId);
  // Schematic (not-to-scale) separator width in SVG px, log-scaled like the 3D slab (Nafion 117 ≈ 8 px).
  const separatorWidthPx =
    (separatorSchematicThickness(resolveMembraneSeparator(config).effectiveThicknessM) / 0.022) * 8;
  const gdlShortLabel =
    gdl.architecture === 'rolled-ac-mesh'
      ? 'PTFE/SS'
      : gdl.ptfeDiffusionLayers > 0
        ? `${gdl.ptfeDiffusionLayers} DL PTFE`
        : t.viewport2d.gdlPtfe;

  const hCellAnodeX = Math.max(122, 166 - Math.min(36, anodeThicknessPx));
  const hCellAnodeW = Math.min(36, anodeThicknessPx);

  // Computed L2 1D S(x) SVG gradient stops (strictly populated ONLY in L2!)
  const l2Profile = config.fidelity === 'L2' ? snapshot.l2Profile : null;
  const l2Stops = (() => {
    if (!l2Profile) return null;
    const meta = extractL2FieldMeta(l2Profile, 'substrate');
    const span = meta.max - meta.min;
    const count = 8;
    return Array.from({ length: count }, (_, idx) => {
      const frac = idx / (count - 1);
      const nodeIdx = Math.min(meta.values.length - 1, Math.round(frac * (meta.values.length - 1)));
      const val = meta.values[nodeIdx] ?? meta.min;
      const tNorm = span > 1e-12 ? (val - meta.min) / span : 0.5;
      const [r, g, b] = sampleScientificColormap('substrate', tNorm);
      return { offset: `${Math.round(frac * 100)}%`, color: `rgb(${r},${g},${b})` };
    });
  })();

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
        <defs>
          {/* Procedural SVG material patterns matching 3D anode material classes */}
          <pattern id="pat-2d-cloth" width="8" height="8" patternUnits="userSpaceOnUse">
            <rect width="8" height="8" fill="#23272e" />
            <path d="M0 0L8 8M-2 6L2 10M6 -2L10 2" stroke="#475569" strokeWidth="1.5" />
            <path d="M8 0L0 8" stroke="#111827" strokeWidth="1.2" />
          </pattern>
          <pattern id="pat-2d-felt" width="10" height="10" patternUnits="userSpaceOnUse">
            <rect width="10" height="10" fill="#2d2926" />
            <path d="M1 2L9 5M2 9L8 1M0 6L6 9" stroke="#57534e" strokeWidth="1" />
          </pattern>
          <pattern id="pat-2d-mesh" width="7" height="7" patternUnits="userSpaceOnUse">
            <rect width="7" height="7" fill="transparent" />
            <path d="M0 3.5H7M3.5 0V7" stroke="#94a3b8" strokeWidth="1.4" />
          </pattern>
          <pattern id="pat-2d-foam" width="10" height="10" patternUnits="userSpaceOnUse">
            <rect width="10" height="10" fill="#1e242c" />
            <circle cx="3" cy="3" r="2.2" fill="none" stroke="#64748b" strokeWidth="1.2" />
            <circle cx="8" cy="8" r="2" fill="none" stroke="#64748b" strokeWidth="1.2" />
          </pattern>
          <pattern id="pat-2d-granular" width="8" height="8" patternUnits="userSpaceOnUse">
            <rect width="8" height="8" fill="#18181b" />
            <circle cx="2.5" cy="2.5" r="1.8" fill="#3f3f46" />
            <circle cx="6.2" cy="5.8" r="1.7" fill="#52525b" />
          </pattern>
          <pattern id="pat-2d-brush" width="10" height="8" patternUnits="userSpaceOnUse">
            <rect width="10" height="8" fill="#1f2329" />
            <line x1="5" y1="0" x2="5" y2="8" stroke="#cbd5e1" strokeWidth="1.6" />
            <path d="M0 2L10 2M0 6L10 6" stroke="#475569" strokeWidth="1.1" />
          </pattern>
          <pattern id="pat-2d-planar" width="8" height="8" patternUnits="userSpaceOnUse">
            <rect width="8" height="8" fill="#374151" />
            <line x1="0" y1="4" x2="8" y2="4" stroke="#4b5563" strokeWidth="1" />
          </pattern>
          {l2Stops && (
            <linearGradient id="grad-2d-l2-sx" x1="0%" y1="0%" x2="100%" y2="0%">
              {l2Stops.map((s, idx) => (
                <stop key={idx} offset={s.offset} stopColor={s.color} />
              ))}
            </linearGradient>
          )}
        </defs>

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
            {/* Single-chamber Air-Cathode MFC */}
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
            {/* Anode Electrode (textured by material class, width scaled by L_a) */}
            <rect
              x={anodeRectX}
              y={anodeY}
              width={anodeThicknessPx}
              height={anodeHeight}
              rx="3"
              fill={anodeFillPattern}
              stroke={strokeFor('anodeElectrode', '#64748b')}
              strokeWidth="2"
              {...interactiveProps('anodeElectrode')}
            />
            {/* Computed L2 1D S(x) mini-strip strictly when L2 is active */}
            {l2Stops && (
              <g data-testid="fallback-2d-l2-strip">
                <rect
                  x={anodeRectX + 1}
                  y={anodeY + anodeHeight - 16}
                  width={Math.max(10, anodeThicknessPx - 2)}
                  height="13"
                  rx="2"
                  fill="url(#grad-2d-l2-sx)"
                  stroke="#e2e8f0"
                  strokeWidth="1"
                />
              </g>
            )}
            {/* Distinct EPS Biofilm Layer */}
            {biofilmWidth > 0 && (
              <rect
                x={anodeRightX}
                y={anodeY + 6}
                width={biofilmWidth}
                height={Math.max(40, anodeHeight - 12)}
                rx="5"
                fill="#65a30d"
                fillOpacity="0.72"
                stroke={strokeFor('biofilm', '#4d7c0f')}
                strokeWidth="1.5"
                {...interactiveProps('biofilm')}
              />
            )}
            {/* Anode thickness L_a dimension callout */}
            <text
              x={anodeRectX + anodeThicknessPx * 0.5}
              y={anodeY - 6}
              textAnchor="middle"
              fill={textMuted}
              fontSize="10"
              fontWeight="600"
            >
              Lₐ {anodeThicknessMm.toFixed(1)}mm{l2Stops ? ' · L2 S(x)' : ''}
            </text>
            {/* Optional electrolyte-facing separator (schematic thickness). */}
            {membrane.id !== 'membraneless' && separatorWidthPx > 0 && (
              <rect
                data-testid="air-cathode-separator-2d"
                x={454 - separatorWidthPx}
                y={cathodeY}
                width={separatorWidthPx}
                height={cathodeHeight}
                fill={membrane.color}
                stroke={strokeFor('membrane', '#6366f1')}
                strokeWidth="1.5"
                {...interactiveProps('membrane')}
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
            {/* Anode (textured + thickness-scaled) */}
            <rect
              x={hCellAnodeX}
              y={anodeY}
              width={hCellAnodeW}
              height={anodeHeight}
              rx="3"
              fill={anodeFillPattern}
              stroke={strokeFor('anodeElectrode', '#64748b')}
              strokeWidth="2"
              {...interactiveProps('anodeElectrode')}
            />
            {l2Stops && (
              <rect
                x={hCellAnodeX + 1}
                y={anodeY + anodeHeight - 16}
                width={Math.max(10, hCellAnodeW - 2)}
                height="13"
                rx="2"
                fill="url(#grad-2d-l2-sx)"
                stroke="#e2e8f0"
                strokeWidth="1"
                data-testid="fallback-2d-l2-strip"
              />
            )}
            {/* Biofilm */}
            {biofilmWidth > 0 && (
              <rect
                x="166"
                y={anodeY + 6}
                width={biofilmWidth}
                height={Math.max(40, anodeHeight - 12)}
                rx="5"
                fill="#65a30d"
                fillOpacity="0.72"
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
