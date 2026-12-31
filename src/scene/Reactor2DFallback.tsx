import { useMemo, useState, type KeyboardEvent } from 'react';
import {
  getCathodeMaterial,
  getGdl,
  getMembraneMaterial,
  resolveAnodeMaterial,
  resolveAnodeThickness,
} from '../data/catalogs/materials.ts';
import type { TranslationDictionary } from '../i18n/types.ts';
import { resolveElectrodeAreas, resolveMembraneSeparator } from '../simulation/engine.ts';
import type { SimulationConfig, SimulationSnapshot } from '../simulation/types.ts';
import type { ReferenceStatus } from '../worker/protocol.ts';
import {
  type Cathode2DVisualKind,
  formatSpacingDisplay,
  resolve2DCathodeVisualKind,
  resolveDisplayedEffectiveSpacingM,
  resolveHighlightedDimensionDescriptor,
} from './overlays/dimensionHighlight.ts';
import {
  type ActiveL2FieldKey,
  buildColormapCssGradient,
  computeL2ActiveZoneMetrics,
  extractL2FieldMeta,
  sampleScientificColormap,
} from './overlays/l2Colormaps.ts';
import { formatLocaleFixed, SCENE_COPY } from './sceneCopy.ts';
import { separatorSchematicThickness } from './separatorSchematic.ts';
import {
  type HighlightedDimension,
  normalizeVisualMode,
  type ReactorPartId,
  resolveFlowVisualActivity,
  type SceneVisualMode,
  type StudioTheme,
} from './types.ts';
import './scene-overlays.css';

export interface Reactor2DFallbackProps {
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  studioTheme: StudioTheme;
  selectedPart: ReactorPartId | null;
  onSelectPart: (part: ReactorPartId) => void;
  t: TranslationDictionary;
  /** Optional scene visual mode (normalized to 'static' | 'flow'; defaults to 'flow') */
  visualMode?: SceneVisualMode;
  /** Optional interactively highlighted reactor dimension (#63/#60) */
  highlightedDimension?: HighlightedDimension | null;
  /** Explicit atomic scene sync status (Issue #37) */
  syncStatus?: ReferenceStatus;
  /** Optional error detail when syncStatus === 'error' */
  syncError?: string | null;
  /** True when recovery requires restarting a crashed/degraded worker */
  needsWorkerRestart?: boolean;
  /** Retry solve or restart worker action */
  onRetrySync?: () => void;
  /** Hide built-in sync status badge when ShowcaseHud renders its own status banner */
  hideSyncBadge?: boolean;
}

const L2_2D_FIELDS: readonly { key: ActiveL2FieldKey; label: string }[] = [
  { key: 'substrate', label: 'S(x)' },
  { key: 'oxygen', label: 'O₂(x)' },
  { key: 'current', label: 'i_v(x)' },
  { key: 'phi_s', label: 'φ_s' },
  { key: 'phi_l', label: 'φ_l' },
];

function resolve2DAnodePatternId(materialId: string, structureClass: string): string {
  if (materialId === 'stainless-mesh') return 'url(#pat-2d-mesh)';
  if (structureClass === 'brush' || materialId === 'graphite-brush') return 'url(#pat-2d-brush)';
  if (structureClass === 'cloth') return 'url(#pat-2d-cloth)';
  if (structureClass === 'felt' || structureClass === 'paper') return 'url(#pat-2d-felt)';
  if (structureClass === 'foam') return 'url(#pat-2d-foam)';
  if (structureClass === 'granular') return 'url(#pat-2d-granular)';
  return 'url(#pat-2d-planar)';
}

function resolve2DCathodeFill(kind: Cathode2DVisualKind, fallbackColor: string): string {
  switch (kind) {
    case 'felt':
      return 'url(#pat-2d-cathode-felt)';
    case 'cloth':
      return 'url(#pat-2d-cathode-cloth)';
    case 'paper':
      return 'url(#pat-2d-cathode-felt)';
    case 'planar':
      return 'url(#pat-2d-cathode-planar)';
    case 'mesh':
      return 'url(#pat-2d-mesh)';
    case 'foam':
      return 'url(#pat-2d-foam)';
    case 'granular':
      return 'url(#pat-2d-granular)';
    case 'brush':
      return 'url(#pat-2d-brush)';
    case 'metal':
      return '#94a3b8';
    case 'catalyst':
      return fallbackColor || '#64748b';
  }
}

export function Reactor2DFallback({
  config,
  snapshot,
  studioTheme,
  selectedPart,
  onSelectPart,
  t,
  visualMode = 'flow',
  highlightedDimension = null,
  syncStatus = 'ready',
  syncError = null,
  needsWorkerRestart = false,
  onRetrySync,
  hideSyncBadge = false,
}: Reactor2DFallbackProps) {
  const [activeL2Field, setActiveL2Field] = useState<ActiveL2FieldKey>('substrate');

  const locale: 'en' | 'pl' =
    t.units.codShort === 'ChZT'
      ? 'pl'
      : typeof document !== 'undefined' && document.documentElement.lang?.toLowerCase().startsWith('pl')
        ? 'pl'
        : 'en';
  const copy = SCENE_COPY[locale];

  const normalizedVisualMode = normalizeVisualMode(visualMode);
  const flowActivity = useMemo(
    () => resolveFlowVisualActivity(config, snapshot, normalizedVisualMode),
    [config, snapshot, normalizedVisualMode]
  );

  const isLight = studioTheme === 'light';
  const voltageMv = formatLocaleFixed(snapshot.outputs.voltageV * 1000, 1, locale);
  const currentMa = formatLocaleFixed(snapshot.outputs.currentA * 1000, 2, locale);
  const powerDensityMw = formatLocaleFixed(snapshot.outputs.powerDensityWpm2 * 1000, 1, locale);
  const codMgL = formatLocaleFixed(snapshot.state.codKgPerM3 * 1000, 0, locale);
  const isAirCathode = config.topology === 'air-cathode-mfc';
  const hasElectronFlow = flowActivity.electronPulses;
  const hasIonFlow = flowActivity.ionTransport;
  const hasLiquidFlow = flowActivity.liquidFlow;
  const hasAmbientO2Flow = flowActivity.ambientOxygenPlumes;
  const displayedEffectiveSpacingM = resolveDisplayedEffectiveSpacingM(config).effectiveGapM;

  const highlightedDescriptor = useMemo(
    () =>
      highlightedDimension
        ? resolveHighlightedDimensionDescriptor(config, highlightedDimension, locale)
        : null,
    [config, highlightedDimension, locale]
  );

  const biofilmWidth =
    snapshot.biofilmCoverage <= 0
      ? 0
      : Math.max(
          7,
          Math.min(28, 6 + (snapshot.biofilmThicknessUm / 100) * 14 + snapshot.biofilmCoverage * 8)
        );
  const { anodeAreaM2, cathodeAreaM2 } = resolveElectrodeAreas(config);
  const resolvedAnodeMat = resolveAnodeMaterial(config);
  const resolvedAnodeThickness = resolveAnodeThickness(config, resolvedAnodeMat);
  const effectiveAnodeThicknessM = resolvedAnodeThickness.effectiveThicknessM;
  const anodeHeight = Math.max(66, Math.min(156, 56 + Math.sqrt(anodeAreaM2 * 10000) * 14));
  const cathodeHeight = Math.max(66, Math.min(156, 56 + Math.sqrt(cathodeAreaM2 * 10000) * 14));
  const anodeThicknessMm = effectiveAnodeThicknessM * 1000;
  const anodeThicknessDigits = anodeThicknessMm < 1 ? 2 : 1;
  const anodeThicknessPx = Math.max(
    14,
    Math.min(54, 14 + (effectiveAnodeThicknessM / 0.03) * 40)
  );
  const anodeRectX =
    config.gapConvention === 'fixed_chamber_depth' ? 162 : Math.max(138, 204 - anodeThicknessPx);
  const anodeRightX = anodeRectX + anodeThicknessPx;
  const anodeY = 205 - anodeHeight * 0.5;
  const cathodeY = 205 - cathodeHeight * 0.5;
  const anodeMat = resolvedAnodeMat.record;
  const isCustomAnode = resolvedAnodeMat.isCustom;
  const localizedAnodeName =
    t.research.materialLabels.anodes[config.anodeMaterialId]?.name ?? anodeMat.name;
  const anodeFillPattern = resolve2DAnodePatternId(anodeMat.id, anodeMat.structureClass);

  const gdl = getGdl(config.gdlId);
  const cathodeMat = getCathodeMaterial(config.cathodeMaterialId, config.customCathodeProfile);
  const isBareCathode =
    config.catalystLoadingMgPerCm2 === null ||
    (config.catalystLoadingMgPerCm2 !== undefined && config.catalystLoadingMgPerCm2 <= 0) ||
    cathodeMat.referenceLoadingMgPerCm2.value === null;
  const cathode2DKind = resolve2DCathodeVisualKind(
    cathodeMat.id,
    cathodeMat.chemistryClass,
    isBareCathode ? cathodeMat.supportMaterial : undefined
  );
  const cathodeFill = resolve2DCathodeFill(cathode2DKind, cathodeMat.color);
  const hCellCathodeW =
    cathode2DKind === 'felt' || cathode2DKind === 'foam' || cathode2DKind === 'granular' ? 32 : 26;
  const membrane = getMembraneMaterial(config.membraneMaterialId, config.customMembraneProfile);
  // Single-resolver separator thickness (identical law for BOTH Air-Cathode & H-Cell!)
  const resolvedSep = resolveMembraneSeparator(config);
  const separatorWidthPx = resolvedSep.present
    ? (separatorSchematicThickness(resolvedSep.effectiveThicknessM) / 0.022) * 8
    : 0;
  const hCellSepWidthPx = resolvedSep.present
    ? Math.max(6, Math.min(28, separatorWidthPx * 1.65))
    : 6;
  const hCellSepX = 330 - hCellSepWidthPx * 0.5;

  const gdlShortLabel =
    gdl.architecture === 'rolled-ac-mesh'
      ? 'PTFE/SS'
      : gdl.ptfeDiffusionLayers > 0
        ? `${gdl.ptfeDiffusionLayers} DL PTFE`
        : t.viewport2d.gdlPtfe;

  const hCellAnodeX = Math.max(122, 166 - Math.min(36, anodeThicknessPx));
  const hCellAnodeW = Math.min(36, anodeThicknessPx);

  // Computed L2 1D multi-field SVG gradient stops (strictly populated ONLY in L2!)
  const l2Profile = config.fidelity === 'L2' ? snapshot.l2Profile : null;
  const l2Meta = useMemo(
    () => (l2Profile ? extractL2FieldMeta(l2Profile, activeL2Field, locale) : null),
    [l2Profile, activeL2Field, locale]
  );
  const activeZone = useMemo(
    () => (l2Profile ? computeL2ActiveZoneMetrics(l2Profile) : null),
    [l2Profile]
  );

  const l2Stops = useMemo(() => {
    if (!l2Meta) return null;
    const span = l2Meta.max - l2Meta.min;
    const count = 8;
    return Array.from({ length: count }, (_, idx) => {
      const frac = idx / (count - 1);
      const nodeIdx = Math.min(
        l2Meta.values.length - 1,
        Math.round(frac * (l2Meta.values.length - 1))
      );
      const val = l2Meta.values[nodeIdx] ?? l2Meta.min;
      const tNorm = span > 1e-12 ? (val - l2Meta.min) / span : 0.5;
      const [r, g, b] = sampleScientificColormap(l2Meta.key, tNorm);
      return { offset: `${Math.round(frac * 100)}%`, color: `rgb(${r},${g},${b})` };
    });
  }, [l2Meta]);

  // Live fidelity / material / state badge (replaces hardcoded "Live Reference · 65% X_max")
  const liveBadgeText = useMemo(() => {
    const fidLabel =
      config.fidelity === 'L2'
        ? `${copy.fidelityL2Prefix} (N=${snapshot.l2Profile?.meshNodes ?? 40})`
        : config.fidelity === 'L0'
          ? copy.fidelityL0
          : copy.fidelityL1;
    if (snapshot.snapshotKind === 'experiment') {
      const days = snapshot.state.timeS / 86400;
      return `${copy.experimentDayPrefix} ${formatLocaleFixed(days, 1, locale)} · ${fidLabel} (${formatLocaleFixed(snapshot.biofilmCoverage * 100, 0, locale)}%)`;
    }
    if (config.fidelity === 'L0') {
      return `${copy.liveReference} · ${fidLabel}`;
    }
    return `${copy.liveReference} · ${fidLabel} · ${localizedAnodeName}`;
  }, [
    config.fidelity,
    snapshot.snapshotKind,
    snapshot.state.timeS,
    snapshot.biofilmCoverage,
    snapshot.l2Profile?.meshNodes,
    copy,
    locale,
    localizedAnodeName,
  ]);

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

  const wirePathD = isAirCathode
    ? 'M 190 120 L 190 52 L 470 52 L 470 120'
    : 'M 155 125 L 155 52 L 505 52 L 505 125';

  return (
    <div
      className={`fallback-2d-container ${isLight ? 'theme-light' : 'theme-dark'}`}
      role="region"
      aria-label={t.research.twoDFallback}
      data-sync-status={syncStatus}
      data-visual-mode={normalizedVisualMode}
      data-flow-electrons={hasElectronFlow ? 'true' : 'false'}
      data-flow-ions={hasIonFlow ? 'true' : 'false'}
      data-flow-liquid={hasLiquidFlow ? 'true' : 'false'}
    >
      {/* Live Fidelity, Material & Atomic Sync Status Bar */}
      <div className="fallback-2d-topbar">
        <div className="fallback-2d-badge" data-testid="fallback-2d-fidelity-badge">
          <span className={`studio-fidelity-dot fidelity-${config.fidelity}`} aria-hidden="true" />
          <span>{liveBadgeText}</span>
        </div>
        {!hideSyncBadge && syncStatus === 'updating' && (
          <span
            className="scene-sync-pill is-updating"
            role="status"
            aria-live="polite"
            data-testid="scene-sync-status"
            title={copy.syncUpdatingDetail}
          >
            {copy.syncUpdatingBadge}
          </span>
        )}
        {!hideSyncBadge && syncStatus === 'error' && (
          <div
            className="scene-sync-pill is-error"
            role="alert"
            data-testid="scene-sync-error"
            title={syncError ?? copy.syncErrorBadge}
          >
            <span>{copy.syncErrorBadge}</span>
            {onRetrySync && (
              <button
                type="button"
                className="scene-sync-retry-btn"
                data-testid="scene-sync-retry-btn"
                onClick={onRetrySync}
              >
                {needsWorkerRestart ? copy.syncRestartBtn : copy.syncRetryBtn}
              </button>
            )}
          </div>
        )}
      </div>

      {highlightedDescriptor && (
        <div
          className={`fallback-2d-dimension-callout${highlightedDescriptor.isOverlapping ? ' is-overlap' : ''}`}
          data-testid="fallback-2d-dimension-callout"
          data-highlighted-dimension={highlightedDescriptor.dimension}
          data-dimension-axis={highlightedDescriptor.axis}
          role="status"
          aria-live="polite"
        >
          <span className="studio-dim-axis-chip" aria-hidden="true">
            {highlightedDescriptor.axis === 'D' ? '⌀' : `${highlightedDescriptor.axis}↔`}
          </span>
          <span className="fallback-2d-dim-title">{highlightedDescriptor.title}:</span>
          <strong>{highlightedDescriptor.formattedValue}</strong>
          <span className="fallback-2d-dim-note">
            ·{' '}
            {highlightedDescriptor.dimension === 'width' && !highlightedDescriptor.isCylindrical
              ? copy.dimWidth2dNormalNote
              : highlightedDescriptor.distinctionNote}{' '}
            ({copy.dimSchematic2dNote})
          </span>
        </div>
      )}

      <svg viewBox="0 0 660 356" className="fallback-2d-svg">
        <defs>
          {/* Procedural SVG material patterns matching 3D anode material classes */}
          <pattern id="pat-2d-cloth" width="8" height="8" patternUnits="userSpaceOnUse">
            <rect width="8" height="8" fill={isCustomAnode ? anodeMat.color : '#23272e'} />
            <path d="M0 0L8 8M-2 6L2 10M6 -2L10 2" stroke="#475569" strokeWidth="1.5" />
            <path d="M8 0L0 8" stroke="#111827" strokeWidth="1.2" />
          </pattern>
          <pattern id="pat-2d-felt" width="10" height="10" patternUnits="userSpaceOnUse">
            <rect width="10" height="10" fill={isCustomAnode ? anodeMat.color : '#2d2926'} />
            <path d="M1 2L9 5M2 9L8 1M0 6L6 9" stroke="#57534e" strokeWidth="1" />
          </pattern>
          <pattern id="pat-2d-mesh" width="7" height="7" patternUnits="userSpaceOnUse">
            <rect width="7" height="7" fill="transparent" />
            <path d="M0 3.5H7M3.5 0V7" stroke="#94a3b8" strokeWidth="1.4" />
          </pattern>
          <pattern id="pat-2d-foam" width="10" height="10" patternUnits="userSpaceOnUse">
            <rect width="10" height="10" fill={isCustomAnode ? anodeMat.color : '#1e242c'} />
            <circle cx="3" cy="3" r="2.2" fill="none" stroke="#64748b" strokeWidth="1.2" />
            <circle cx="8" cy="8" r="2" fill="none" stroke="#64748b" strokeWidth="1.2" />
          </pattern>
          <pattern id="pat-2d-granular" width="8" height="8" patternUnits="userSpaceOnUse">
            <rect width="8" height="8" fill={isCustomAnode ? anodeMat.color : '#18181b'} />
            <circle cx="2.5" cy="2.5" r="1.8" fill="#3f3f46" />
            <circle cx="6.2" cy="5.8" r="1.7" fill="#52525b" />
          </pattern>
          <pattern id="pat-2d-brush" width="10" height="8" patternUnits="userSpaceOnUse">
            <rect width="10" height="8" fill={isCustomAnode ? anodeMat.color : '#1f2329'} />
            <line x1="5" y1="0" x2="5" y2="8" stroke="#cbd5e1" strokeWidth="1.6" />
            <path d="M0 2L10 2M0 6L10 6" stroke="#475569" strokeWidth="1.1" />
          </pattern>
          <pattern id="pat-2d-planar" width="8" height="8" patternUnits="userSpaceOnUse">
            <rect width="8" height="8" fill={isCustomAnode ? anodeMat.color : '#374151'} />
            <line x1="0" y1="4" x2="8" y2="4" stroke="#4b5563" strokeWidth="1" />
          </pattern>
          {/* Dedicated cathode substrate patterns (#61 bare carbon felt / cloth / planar) */}
          <pattern id="pat-2d-cathode-felt" width="10" height="10" patternUnits="userSpaceOnUse">
            <rect width="10" height="10" fill={cathodeMat.color || '#2d2926'} />
            <path d="M1 2L9 5M2 9L8 1M0 6L6 9" stroke="#64748b" strokeWidth="1.05" />
          </pattern>
          <pattern id="pat-2d-cathode-cloth" width="8" height="8" patternUnits="userSpaceOnUse">
            <rect width="8" height="8" fill={cathodeMat.color || '#23272e'} />
            <path d="M0 0L8 8M-2 6L2 10M6 -2L10 2" stroke="#64748b" strokeWidth="1.4" />
          </pattern>
          <pattern id="pat-2d-cathode-planar" width="8" height="8" patternUnits="userSpaceOnUse">
            <rect width="8" height="8" fill={cathodeMat.color || '#374151'} />
            <line x1="0" y1="4" x2="8" y2="4" stroke="#6b7280" strokeWidth="1" />
          </pattern>
          <marker
            id="fb-arrow-ion"
            viewBox="0 0 8 8"
            refX="6"
            refY="4"
            markerWidth="6"
            markerHeight="6"
            orient="auto"
          >
            <path d="M 0 1 L 7 4 L 0 7 z" fill="#ef4444" />
          </marker>
          <marker
            id="fb-arrow-o2"
            viewBox="0 0 8 8"
            refX="6"
            refY="4"
            markerWidth="6"
            markerHeight="6"
            orient="auto"
          >
            <path d="M 0 1 L 7 4 L 0 7 z" fill="#0ea5e9" />
          </marker>
          <marker
            id="fb-arrow-liquid"
            viewBox="0 0 8 8"
            refX="6"
            refY="4"
            markerWidth="6"
            markerHeight="6"
            orient="auto"
          >
            <path d="M 0 1 L 7 4 L 0 7 z" fill="#0284c7" />
          </marker>
          <marker
            id="fb-arrow-dim-end"
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="6"
            markerHeight="6"
            orient="auto"
          >
            <path d="M 0 1 L 7 4 L 0 7 z" fill="#d97706" />
          </marker>
          <marker
            id="fb-arrow-dim-start"
            viewBox="0 0 8 8"
            refX="1"
            refY="4"
            markerWidth="6"
            markerHeight="6"
            orient="auto"
          >
            <path d="M 7 1 L 0 4 L 7 7 z" fill="#d97706" />
          </marker>
          {l2Stops && (
            <linearGradient id="grad-2d-l2-field" x1="0%" y1="0%" x2="100%" y2="0%">
              {l2Stops.map((s, idx) => (
                <stop key={idx} offset={s.offset} stopColor={s.color} />
              ))}
            </linearGradient>
          )}
        </defs>

        {/* External Circuit Wire Visual + Wide Transparent Pointer Hit-Target (no duplicate Tab stop!) */}
        <path
          d={wirePathD}
          fill="none"
          stroke={strokeFor('externalCircuit', '#0ea5e9')}
          strokeWidth="4"
          pointerEvents="none"
        />
        {hasElectronFlow && (
          <path
            d={wirePathD}
            fill="none"
            stroke="#bae6fd"
            strokeWidth="2.5"
            className="fallback-2d-flow-dash"
            pointerEvents="none"
          />
        )}
        <path
          d={wirePathD}
          fill="none"
          stroke="transparent"
          strokeWidth="22"
          className="clickable-svg"
          pointerEvents="stroke"
          onClick={() => onSelectPart('externalCircuit')}
        />

        {/* Single Accessible Button & Solid Hitbox for External Load Module */}
        <g
          data-testid="fallback-2d-external-circuit"
          {...interactiveProps('externalCircuit')}
        >
          <rect
            x="252"
            y="28"
            width="156"
            height="46"
            rx="6"
            fill={isLight ? '#ffffff' : '#1e293b'}
            stroke={strokeFor('externalCircuit', '#0284c7')}
            strokeWidth="2"
          />
          <text
            x="330"
            y="47"
            textAnchor="middle"
            fill={textPrimary}
            fontSize="13"
            fontWeight="700"
            pointerEvents="none"
          >
            {voltageMv} {t.units.millivolts} · {currentMa} {t.units.milliamperes}
          </text>
          <text
            x="330"
            y="65"
            textAnchor="middle"
            fill="var(--chart-sky)"
            fontSize="12"
            fontWeight="600"
            pointerEvents="none"
          >
            {powerDensityMw} {t.units.milliwattsPerM2} · e⁻ →
          </text>
        </g>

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
            {/* Computed L2 1D Multi-Field Strip strictly when L2 is active */}
            {l2Stops && (
              <g data-testid="fallback-2d-l2-strip" pointerEvents="none">
                <rect
                  x={anodeRectX + 1}
                  y={anodeY + anodeHeight - 16}
                  width={Math.max(10, anodeThicknessPx - 2)}
                  height="13"
                  rx="2"
                  fill="url(#grad-2d-l2-field)"
                  stroke="#e2e8f0"
                  strokeWidth="1"
                />
              </g>
            )}
            {/* Distinct EPS Biofilm Layer (consistent enhanced visibility in Static & Flow) */}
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
            {/* Anode thickness L_a dimension callout (proper space before mm!) */}
            <text
              x={anodeRectX + anodeThicknessPx * 0.5}
              y={anodeY - 6}
              textAnchor="middle"
              fill={textMuted}
              fontSize="10"
              fontWeight="600"
            >
              Lₐ {formatLocaleFixed(anodeThicknessMm, anodeThicknessDigits, locale)} mm
              {l2Meta ? ` · L2 ${l2Meta.shortLabel}` : ''}
            </text>
            {/* Optional electrolyte-facing separator (schematic thickness via resolveMembraneSeparator) */}
            {resolvedSep.present && separatorWidthPx > 0 && (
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
            {/* Air-Cathode Substrate / Catalyst + GDL on right wall */}
            <rect
              data-testid="fallback-2d-cathode"
              data-cathode-visual-kind={cathode2DKind}
              x="454"
              y={cathodeY}
              width="26"
              height={cathodeHeight}
              rx="3"
              fill={cathodeFill}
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
            {/* Reduced-motion-safe schematic transport cues (strictly gated by physical state!) */}
            {hasIonFlow && (
              <line
                x1={anodeRightX + biofilmWidth + 14}
                y1="186"
                x2={454 - separatorWidthPx - 14}
                y2="186"
                stroke="#ef4444"
                strokeWidth="2"
                className="fallback-2d-flow-dash-slow"
                markerEnd="url(#fb-arrow-ion)"
                pointerEvents="none"
              />
            )}
            {hasAmbientO2Flow && (
              <g pointerEvents="none">
                <line
                  x1="564"
                  y1="164"
                  x2="486"
                  y2="164"
                  stroke="#0ea5e9"
                  strokeWidth="1.8"
                  className="fallback-2d-flow-dash-slow"
                  markerEnd="url(#fb-arrow-o2)"
                />
                <line
                  x1="564"
                  y1="246"
                  x2="486"
                  y2="246"
                  stroke="#0ea5e9"
                  strokeWidth="1.8"
                  className="fallback-2d-flow-dash-slow"
                  markerEnd="url(#fb-arrow-o2)"
                />
              </g>
            )}
            {hasLiquidFlow && (
              <g data-testid="fallback-2d-liquid-flow" pointerEvents="none">
                <line
                  x1="56"
                  y1="205"
                  x2="114"
                  y2="205"
                  stroke="#0284c7"
                  strokeWidth="2.2"
                  className="fallback-2d-flow-dash-slow"
                  markerEnd="url(#fb-arrow-liquid)"
                />
                <text x="84" y="196" textAnchor="middle" fill="#0284c7" fontSize="10" fontWeight="600">
                  {copy.fallback2dLiquidFlow}
                </text>
              </g>
            )}
            <text
              x="540"
              y="198"
              textAnchor="middle"
              fill="var(--chart-sky)"
              fontSize="13.5"
              fontWeight="700"
            >
              {t.viewport2d.ambientOxygen}
            </text>
            <text x="540" y="218" textAnchor="middle" fill={textMuted} fontSize="12">
              {gdlShortLabel}
            </text>
            <text
              x="330"
              y="214"
              textAnchor="middle"
              fill="var(--chart-red)"
              fontSize="13"
              fontWeight="600"
            >
              {t.viewport2d.cationsFlow}
            </text>
            <text x="295" y="328" textAnchor="middle" fill={textPrimary} fontSize="13">
              {t.reactorParts.anodeChamber} ({codMgL} {t.units.mgPerL} {t.units.codShort} ·{' '}
              {formatSpacingDisplay(displayedEffectiveSpacingM, locale)})
            </text>
          </>
        ) : (
          <>
            {/* Dual-Chamber H-Cell MFC */}
            <rect
              x="80"
              y="110"
              width={hCellSepX - 80}
              height="190"
              rx="10"
              fill={isLight ? '#fef3c7' : '#292524'}
              fillOpacity={isLight ? 0.55 : 0.85}
              stroke={strokeFor('anodeChamber', strokePrimary)}
              strokeWidth="2.5"
              {...interactiveProps('anodeChamber')}
            />
            <rect
              x={hCellSepX + hCellSepWidthPx}
              y="110"
              width={580 - (hCellSepX + hCellSepWidthPx)}
              height="190"
              rx="10"
              fill={isLight ? '#e0f2fe' : '#0c2738'}
              fillOpacity={isLight ? 0.65 : 0.85}
              stroke={strokeFor('cathodeChamber', strokePrimary)}
              strokeWidth="2.5"
              {...interactiveProps('cathodeChamber')}
            />
            {/* Separator routed through resolveMembraneSeparator (thickness & color parity!) */}
            <rect
              data-testid="hcell-separator-2d"
              x={hCellSepX}
              y="110"
              width={hCellSepWidthPx}
              height="190"
              fill={resolvedSep.present ? membrane.color : 'transparent'}
              fillOpacity={resolvedSep.present ? 0.88 : 0.2}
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
                fill="url(#grad-2d-l2-field)"
                stroke="#e2e8f0"
                strokeWidth="1"
                data-testid="fallback-2d-l2-strip"
              />
            )}
            <text
              x={hCellAnodeX + hCellAnodeW * 0.5}
              y={anodeY - 6}
              textAnchor="middle"
              fill={textMuted}
              fontSize="10"
              fontWeight="600"
            >
              Lₐ {formatLocaleFixed(anodeThicknessMm, anodeThicknessDigits, locale)} mm
              {l2Meta ? ` · L2 ${l2Meta.shortLabel}` : ''}
            </text>
            {/* Biofilm (consistent enhanced visibility in Static & Flow) */}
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
            {/* Cathode (authentic bare felt / cloth / mesh / catalyst substrate pattern) */}
            <rect
              data-testid="fallback-2d-cathode"
              data-cathode-visual-kind={cathode2DKind}
              x={518 - hCellCathodeW}
              y={cathodeY}
              width={hCellCathodeW}
              height={cathodeHeight}
              rx="4"
              fill={cathodeFill}
              stroke={strokeFor('cathodeElectrode', '#334155')}
              strokeWidth="2"
              {...interactiveProps('cathodeElectrode')}
            />
            {hasIonFlow && (
              <line
                x1={166 + biofilmWidth + 14}
                y1="186"
                x2={518 - hCellCathodeW - 14}
                y2="186"
                stroke="#ef4444"
                strokeWidth="2"
                className="fallback-2d-flow-dash-slow"
                markerEnd="url(#fb-arrow-ion)"
                pointerEvents="none"
              />
            )}
            {hasLiquidFlow && (
              <g data-testid="fallback-2d-liquid-flow" pointerEvents="none">
                <line
                  x1="22"
                  y1="205"
                  x2="74"
                  y2="205"
                  stroke="#0284c7"
                  strokeWidth="2.2"
                  className="fallback-2d-flow-dash-slow"
                  markerEnd="url(#fb-arrow-liquid)"
                />
                <text x="48" y="196" textAnchor="middle" fill="#0284c7" fontSize="9.5" fontWeight="600">
                  {copy.fallback2dLiquidFlow}
                </text>
              </g>
            )}
            <text
              x="330"
              y="214"
              textAnchor="middle"
              fill="var(--chart-red)"
              fontSize="13"
              fontWeight="700"
            >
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

        {/* Interactive 2D Dimension Highlight Overlay (#63/#60) */}
        {highlightedDescriptor && (
          <g
            data-testid="fallback-2d-dimension-highlight"
            data-highlighted-dimension={highlightedDescriptor.dimension}
            data-dimension-axis={highlightedDescriptor.axis}
            pointerEvents="none"
          >
            {highlightedDescriptor.dimension === 'height' && (
              <>
                <line
                  x1={isAirCathode ? 104 : 64}
                  y1="112"
                  x2={isAirCathode ? 104 : 64}
                  y2="298"
                  stroke="#d97706"
                  strokeWidth="2.4"
                  markerStart="url(#fb-arrow-dim-start)"
                  markerEnd="url(#fb-arrow-dim-end)"
                />
                <line
                  x1={isAirCathode ? 98 : 58}
                  y1="110"
                  x2={isAirCathode ? 120 : 80}
                  y2="110"
                  stroke="#d97706"
                  strokeDasharray="3 3"
                  strokeWidth="1.2"
                />
                <line
                  x1={isAirCathode ? 98 : 58}
                  y1="300"
                  x2={isAirCathode ? 120 : 80}
                  y2="300"
                  stroke="#d97706"
                  strokeDasharray="3 3"
                  strokeWidth="1.2"
                />
                <rect
                  x={isAirCathode ? 32 : 4}
                  y="194"
                  width="64"
                  height="22"
                  rx="4"
                  fill={isLight ? '#fef3c7' : '#451a03'}
                  stroke="#d97706"
                  strokeWidth="1.2"
                />
                <text
                  x={isAirCathode ? 64 : 36}
                  y="209"
                  textAnchor="middle"
                  fill={isLight ? '#92400e' : '#fde68a'}
                  fontSize="10.5"
                  fontWeight="700"
                >
                  H {highlightedDescriptor.shortValue}
                </text>
              </>
            )}

            {highlightedDescriptor.dimension === 'depth' && (
              <>
                <line
                  x1={isAirCathode ? 122 : 82}
                  y1="96"
                  x2={isAirCathode ? 468 : hCellSepX - 2}
                  y2="96"
                  stroke="#d97706"
                  strokeWidth="2.4"
                  markerStart="url(#fb-arrow-dim-start)"
                  markerEnd="url(#fb-arrow-dim-end)"
                />
                <line
                  x1={isAirCathode ? 120 : 80}
                  y1="90"
                  x2={isAirCathode ? 120 : 80}
                  y2="112"
                  stroke="#d97706"
                  strokeDasharray="3 3"
                  strokeWidth="1.2"
                />
                <line
                  x1={isAirCathode ? 470 : hCellSepX}
                  y1="90"
                  x2={isAirCathode ? 470 : hCellSepX}
                  y2="112"
                  stroke="#d97706"
                  strokeDasharray="3 3"
                  strokeWidth="1.2"
                />
                <rect
                  x={isAirCathode ? 250 : Math.round((80 + hCellSepX) * 0.5) - 45}
                  y="78"
                  width="90"
                  height="20"
                  rx="4"
                  fill={isLight ? '#fef3c7' : '#451a03'}
                  stroke="#d97706"
                  strokeWidth="1.2"
                />
                <text
                  x={isAirCathode ? 295 : Math.round((80 + hCellSepX) * 0.5)}
                  y="92"
                  textAnchor="middle"
                  fill={isLight ? '#92400e' : '#fde68a'}
                  fontSize="10.5"
                  fontWeight="700"
                >
                  {highlightedDescriptor.isCylindrical ? '⌀' : 'D'} {highlightedDescriptor.shortValue}
                </text>
              </>
            )}

            {highlightedDescriptor.dimension === 'width' && (
              <>
                <rect
                  x={isAirCathode ? 242 : 148}
                  y="246"
                  width="112"
                  height="38"
                  rx="6"
                  fill={isLight ? '#fef3c7' : '#451a03'}
                  fillOpacity="0.95"
                  stroke="#d97706"
                  strokeWidth="1.6"
                />
                <text
                  x={isAirCathode ? 298 : 204}
                  y="262"
                  textAnchor="middle"
                  fill={isLight ? '#92400e' : '#fde68a'}
                  fontSize="11"
                  fontWeight="700"
                >
                  {highlightedDescriptor.isCylindrical ? '⌀' : '⊙ Z'} {highlightedDescriptor.shortValue}
                </text>
                <text
                  x={isAirCathode ? 298 : 204}
                  y="277"
                  textAnchor="middle"
                  fill={isLight ? '#b45309' : '#fcd34d'}
                  fontSize="9"
                  fontWeight="600"
                >
                  {highlightedDescriptor.isCylindrical
                    ? '⌀'
                    : locale === 'pl'
                      ? 'oś Z (w głąb)'
                      : 'Z axis (into view)'}
                </text>
              </>
            )}

            {highlightedDescriptor.dimension === 'spacing' && (
              <>
                <line
                  x1={isAirCathode ? anodeRightX + 2 : 168}
                  y1="274"
                  x2={isAirCathode ? 452 : 518 - hCellCathodeW - 2}
                  y2="274"
                  stroke="#d97706"
                  strokeWidth="2.4"
                  markerStart="url(#fb-arrow-dim-start)"
                  markerEnd="url(#fb-arrow-dim-end)"
                />
                <line
                  x1={isAirCathode ? anodeRightX : 166}
                  y1={anodeY + anodeHeight}
                  x2={isAirCathode ? anodeRightX : 166}
                  y2="282"
                  stroke="#d97706"
                  strokeDasharray="3 3"
                  strokeWidth="1.2"
                />
                <line
                  x1={isAirCathode ? 454 : 518 - hCellCathodeW}
                  y1={cathodeY + cathodeHeight}
                  x2={isAirCathode ? 454 : 518 - hCellCathodeW}
                  y2="282"
                  stroke="#d97706"
                  strokeDasharray="3 3"
                  strokeWidth="1.2"
                />
                <rect
                  x={
                    isAirCathode
                      ? Math.round((anodeRightX + 454) * 0.5) - 46
                      : Math.round((166 + 518 - hCellCathodeW) * 0.5) - 46
                  }
                  y="258"
                  width="92"
                  height="20"
                  rx="4"
                  fill={isLight ? '#fef3c7' : '#451a03'}
                  stroke="#d97706"
                  strokeWidth="1.2"
                />
                <text
                  x={
                    isAirCathode
                      ? Math.round((anodeRightX + 454) * 0.5)
                      : Math.round((166 + 518 - hCellCathodeW) * 0.5)
                  }
                  y="272"
                  textAnchor="middle"
                  fill={isLight ? '#92400e' : '#fde68a'}
                  fontSize="10.5"
                  fontWeight="700"
                >
                  d {highlightedDescriptor.shortValue}
                </text>
              </>
            )}

            {highlightedDescriptor.dimension === 'anodeThickness' && (
              <>
                <line
                  x1={(isAirCathode ? anodeRectX : hCellAnodeX) - 18}
                  y1={anodeY - 18}
                  x2={isAirCathode ? anodeRectX : hCellAnodeX}
                  y2={anodeY - 18}
                  stroke="#d97706"
                  strokeWidth="2.2"
                  markerEnd="url(#fb-arrow-dim-end)"
                />
                <line
                  x1={(isAirCathode ? anodeRightX : hCellAnodeX + hCellAnodeW) + 18}
                  y1={anodeY - 18}
                  x2={isAirCathode ? anodeRightX : hCellAnodeX + hCellAnodeW}
                  y2={anodeY - 18}
                  stroke="#d97706"
                  strokeWidth="2.2"
                  markerEnd="url(#fb-arrow-dim-end)"
                />
                <line
                  x1={isAirCathode ? anodeRectX : hCellAnodeX}
                  y1={anodeY - 24}
                  x2={isAirCathode ? anodeRectX : hCellAnodeX}
                  y2={anodeY}
                  stroke="#d97706"
                  strokeDasharray="3 2"
                  strokeWidth="1.2"
                />
                <line
                  x1={isAirCathode ? anodeRightX : hCellAnodeX + hCellAnodeW}
                  y1={anodeY - 24}
                  x2={isAirCathode ? anodeRightX : hCellAnodeX + hCellAnodeW}
                  y2={anodeY}
                  stroke="#d97706"
                  strokeDasharray="3 2"
                  strokeWidth="1.2"
                />
                <rect
                  x={
                    Math.round(
                      ((isAirCathode ? anodeRectX : hCellAnodeX) +
                        (isAirCathode ? anodeRightX : hCellAnodeX + hCellAnodeW)) *
                        0.5
                    ) - 42
                  }
                  y={Math.max(82, anodeY - 40)}
                  width="84"
                  height="19"
                  rx="4"
                  fill={isLight ? '#fef3c7' : '#451a03'}
                  stroke="#d97706"
                  strokeWidth="1.2"
                />
                <text
                  x={Math.round(
                    ((isAirCathode ? anodeRectX : hCellAnodeX) +
                      (isAirCathode ? anodeRightX : hCellAnodeX + hCellAnodeW)) *
                      0.5
                  )}
                  y={Math.max(95, anodeY - 27)}
                  textAnchor="middle"
                  fill={isLight ? '#92400e' : '#fde68a'}
                  fontSize="10.5"
                  fontWeight="700"
                >
                  Lₐ {highlightedDescriptor.shortValue}
                </text>
              </>
            )}
          </g>
        )}
      </svg>

      {/* L2 Multi-Field Selector + Perceptually Uniform Colorbar Parity (strictly L2 only!) */}
      {l2Meta && (
        <div className="fallback-2d-l2-hud" data-testid="fallback-2d-l2-hud">
          <strong>{copy.fallback2dL2Title}</strong>
          <div
            className="fallback-2d-l2-pills"
            role="group"
            aria-label={copy.l2FieldSelectorAria}
          >
            {L2_2D_FIELDS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                className={`fallback-2d-l2-pill ${activeL2Field === opt.key ? 'active' : ''}`}
                aria-pressed={activeL2Field === opt.key}
                data-l2-field-2d={opt.key}
                onClick={() => setActiveL2Field(opt.key)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="fallback-2d-colorbar-inline">
            <span>{l2Meta.formatValue(l2Meta.min)}</span>
            <div
              className="fallback-2d-colorbar-bar"
              style={{ background: buildColormapCssGradient(l2Meta.key) }}
            />
            <span>{l2Meta.formatValue(l2Meta.max)}</span>
            <span>
              {locale === 'pl' ? l2Meta.titlePl : l2Meta.titleEn} [{l2Meta.unit}]
            </span>
          </div>
          {activeZone && (
            <span>
              {copy.l2AnoxicLabel}:{' '}
              <strong>{formatLocaleFixed(activeZone.anoxicFraction * 100, 0, locale)}%</strong>
            </span>
          )}
        </div>
      )}
    </div>
  );
}
