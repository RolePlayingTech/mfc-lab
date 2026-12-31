import { MOBILE_COPY } from '../../app/mobileCopy.ts';
import { CORPUS_RANGES } from '../../data/catalogs/corpusRanges.ts';
import type { AnodeThicknessDomain } from '../../data/catalogs/materials.ts';
import { formatCompactLocaleNumber, formatFixedLocale } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import {
  CATHODE_RESEARCH_OVERRIDE_SPECS,
  type CathodeResearchOverridePath,
  type resolveAnodePorousProperties,
  type resolveResearchOverrides,
} from '../../simulation/engine.ts';
import {
  ANODE_COLLECTOR_GEOMETRIES,
  ANODE_THICKNESS_STATES,
  type SimulationConfig,
  type SimulationSnapshot,
} from '../../simulation/types.ts';
import { CorpusRangeHint } from './CorpusRangeHint.tsx';
import {
  formatCollapsedGeometrySummary,
  formatMillimetresCompact,
  type GeometryHighlightDimension,
} from './geometryUiHelpers.ts';

export interface GeometrySectionProps {
  readonly config: SimulationConfig;
  readonly snapshot: SimulationSnapshot;
  readonly isOpen: boolean;
  readonly onToggleOpen: () => void;
  readonly isL0: boolean;
  readonly isL2: boolean;
  readonly isHCell: boolean;
  readonly isLiveUpdating: boolean;
  readonly anodeAreaM2: number;
  readonly cathodeAreaM2: number;
  readonly anodeThicknessDomain: AnodeThicknessDomain;
  readonly porousProps: ReturnType<typeof resolveAnodePorousProperties>;
  readonly resolvedOverrides: ReturnType<typeof resolveResearchOverrides>;
  readonly anodeOverrideCount: number;
  readonly onUpdateConfig: (patch: Partial<SimulationConfig>) => void;
  readonly onSetOverride: (path: CathodeResearchOverridePath, value: number) => void;
  readonly onResetOverride: (path: CathodeResearchOverridePath) => void;
  /** Optional Wave 2 hook for interactive 3D/2D dimension highlighting (#63/#60). */
  readonly onHighlightDimension?: (dim: GeometryHighlightDimension | null) => void;
  readonly t: TranslationDictionary;
  readonly locale: Locale;
}

/**
 * De-cluttered Reactor Geometry panel organized into **Reactor chamber / Komora reaktora**
 * and **Electrodes / Elektrody** sub-groups (Issues #64 Part A, #63, #33).
 *
 * - Hides the repetitive grey summary while expanded; shows concise effective liquid volume
 *   and effective surface gap only when collapsed.
 * - Uses plain everyday labels (no inline A_a / A_c / L_a symbols or Ac/Aa ratio chip),
 *   retaining projected-vs-porous explanations in an optional disclosure and diagnostics.
 */
export function GeometrySection({
  config,
  snapshot,
  isOpen,
  onToggleOpen,
  isL0,
  isL2,
  isHCell,
  isLiveUpdating,
  anodeAreaM2,
  cathodeAreaM2,
  anodeThicknessDomain,
  porousProps,
  resolvedOverrides,
  anodeOverrideCount,
  onUpdateConfig,
  onSetOverride,
  onResetOverride,
  onHighlightDimension,
  t,
  locale,
}: GeometrySectionProps) {
  const mc = MOBILE_COPY[locale];
  const gg = t.parameters.geometryGroups;

  const isCylindrical = config.geometry.shape === 'cylindrical';
  const isFixedThicknessAnode = !anodeThicknessDomain.adjustable;
  const anodeAreaCm2 = anodeAreaM2 * 10000;
  const cathodeAreaCm2 = cathodeAreaM2 * 10000;
  const spacingCm = config.electrodeSpacingM * 100;
  const spacingMm = config.electrodeSpacingM * 1000;
  const anodeThicknessMm = config.anodeThicknessM * 1000;
  const nominalVolumeMl = config.anodeVolumeM3 * 1e6;
  const liquidVolumeMl = snapshot.anodeLiquidWorkingVolumeM3 * 1e6;
  const materialVolumeMl = snapshot.anodeMaterialVolumeM3 * 1e6;
  const effectiveGapMm = snapshot.effectiveSurfaceGapM * 1000;

  const volAreaRange = CATHODE_RESEARCH_OVERRIDE_SPECS['anode.volumetricAreaM2PerM3'].validRange;
  const effCondRange = CATHODE_RESEARCH_OVERRIDE_SPECS['anode.effectiveConductivitySPerM'].validRange;

  const collapsedSummary = formatCollapsedGeometrySummary({
    effectiveLiquidVolumeMl: liquidVolumeMl,
    effectiveGapMm,
    requestedGapMm: spacingMm,
    isLiveUpdating,
    updatingLabel: mc.stickyKpi.updatingLive,
    locale,
    t,
  });

  const highlightProps = (dim: GeometryHighlightDimension) =>
    onHighlightDimension
      ? {
          onFocus: () => onHighlightDimension(dim),
          onBlur: () => onHighlightDimension(null),
          onPointerDown: () => onHighlightDimension(dim),
        }
      : {};

  return (
    <section className="card" data-testid="setup-card-geometry">
      <div className="setup-card-header">
        <h3>{t.research.sections.geometry}</h3>
        <button
          type="button"
          className="btn-small setup-section-toggle"
          data-testid="setup-section-toggle-geometry"
          aria-expanded={isOpen}
          onClick={onToggleOpen}
        >
          {isOpen ? mc.setupGroups.hideSection : mc.setupGroups.showSection}{' '}
          {isOpen ? '▴' : '▾'}
        </button>
      </div>

      {!isOpen && (
        <div className="setup-card-summary" data-testid="setup-section-summary-geometry">
          {collapsedSummary}
        </div>
      )}

      {isOpen && (
        <>
          {/* Sub-group 1: Reactor chamber / Komora reaktora */}
          <div className="geometry-subgroup" data-testid="geometry-group-chamber">
            <div className="geometry-subgroup-header">
              <h4>{gg.chamberTitle}</h4>
              <span className="prov-chip">
                {isHCell ? gg.hcellAnodeChamberScope : gg.singleChamberScope}
              </span>
            </div>

            <div className={`geo-triplet ${isL0 ? 'control-disabled' : ''}`}>
              {isCylindrical ? (
                <>
                  <label className="slider-field">
                    <div className="slider-header">
                      <span>{gg.chamberDiameter}</span>
                      <strong>
                        {formatFixedLocale(config.geometry.widthM * 100, 1, locale)}{' '}
                        {t.units.centimeters}
                      </strong>
                    </div>
                    <input
                      type="range"
                      aria-label={gg.chamberDiameter}
                      data-testid="chamber-width-slider"
                      min={4}
                      max={14}
                      step={0.5}
                      disabled={isL0}
                      value={config.geometry.widthM * 100}
                      {...highlightProps('width')}
                      onChange={(e) =>
                        onUpdateConfig({
                          geometry: { ...config.geometry, widthM: Number(e.target.value) / 100 },
                        })
                      }
                    />
                  </label>

                  <label className="slider-field">
                    <div className="slider-header">
                      <span>
                        {t.parameters.chamberHeight}{' '}
                        <span className="geometry-axis-hint">({gg.heightAxisHint})</span>
                      </span>
                      <strong>
                        {formatFixedLocale(config.geometry.heightM * 100, 1, locale)}{' '}
                        {t.units.centimeters}
                      </strong>
                    </div>
                    <input
                      type="range"
                      aria-label={t.parameters.chamberHeight}
                      data-testid="chamber-height-slider"
                      min={4}
                      max={14}
                      step={0.5}
                      disabled={isL0}
                      value={config.geometry.heightM * 100}
                      {...highlightProps('height')}
                      onChange={(e) =>
                        onUpdateConfig({
                          geometry: { ...config.geometry, heightM: Number(e.target.value) / 100 },
                        })
                      }
                    />
                  </label>
                </>
              ) : (
                <>
                  <label className="slider-field">
                    <div className="slider-header">
                      <span>
                        {t.parameters.chamberWidth}{' '}
                        <span className="geometry-axis-hint">({gg.widthAxisHint})</span>
                      </span>
                      <strong>
                        {formatFixedLocale(config.geometry.widthM * 100, 1, locale)}{' '}
                        {t.units.centimeters}
                      </strong>
                    </div>
                    <input
                      type="range"
                      aria-label={t.parameters.chamberWidth}
                      data-testid="chamber-width-slider"
                      min={4}
                      max={14}
                      step={0.5}
                      disabled={isL0}
                      value={config.geometry.widthM * 100}
                      {...highlightProps('width')}
                      onChange={(e) =>
                        onUpdateConfig({
                          geometry: { ...config.geometry, widthM: Number(e.target.value) / 100 },
                        })
                      }
                    />
                  </label>

                  <label className="slider-field">
                    <div className="slider-header">
                      <span>
                        {t.parameters.chamberHeight}{' '}
                        <span className="geometry-axis-hint">({gg.heightAxisHint})</span>
                      </span>
                      <strong>
                        {formatFixedLocale(config.geometry.heightM * 100, 1, locale)}{' '}
                        {t.units.centimeters}
                      </strong>
                    </div>
                    <input
                      type="range"
                      aria-label={t.parameters.chamberHeight}
                      data-testid="chamber-height-slider"
                      min={4}
                      max={14}
                      step={0.5}
                      disabled={isL0}
                      value={config.geometry.heightM * 100}
                      {...highlightProps('height')}
                      onChange={(e) =>
                        onUpdateConfig({
                          geometry: { ...config.geometry, heightM: Number(e.target.value) / 100 },
                        })
                      }
                    />
                  </label>

                  <label className="slider-field">
                    <div className="slider-header">
                      <span>
                        {t.parameters.chamberDepth}{' '}
                        <span className="geometry-axis-hint">({gg.depthAxisHint})</span>
                      </span>
                      <strong>
                        {formatFixedLocale(config.geometry.depthM * 100, 1, locale)}{' '}
                        {t.units.centimeters}
                      </strong>
                    </div>
                    <input
                      type="range"
                      aria-label={t.parameters.chamberDepth}
                      data-testid="chamber-depth-slider"
                      min={4}
                      max={14}
                      step={0.5}
                      disabled={isL0}
                      value={config.geometry.depthM * 100}
                      {...highlightProps('depth')}
                      onChange={(e) =>
                        onUpdateConfig({
                          geometry: { ...config.geometry, depthM: Number(e.target.value) / 100 },
                        })
                      }
                    />
                  </label>
                </>
              )}
            </div>

            <div className="chamber-volume-line" data-testid="chamber-volume-readout">
              <span>
                {isHCell ? gg.anodeChamberNominalVolume : gg.chamberNominalVolume}:{' '}
                <strong>
                  {formatFixedLocale(nominalVolumeMl, 1, locale)} {t.units.milliliters}
                </strong>
              </span>
            </div>
            <small className="catalog-note">{t.parameters.geometryVolumeNote}</small>
          </div>

          {/* Sub-group 2: Electrodes / Elektrody */}
          <div className="geometry-subgroup" data-testid="geometry-group-electrodes">
            <div className="geometry-subgroup-header">
              <h4>{gg.electrodesTitle}</h4>
            </div>

            <label className={`slider-field ${isL0 ? 'control-disabled' : ''}`}>
              <div className="slider-header">
                <span>
                  {t.parameters.electrodeSpacing}{' '}
                  <span className="geometry-axis-hint">({gg.spacingHint})</span>
                </span>
                <strong>
                  {formatMillimetresCompact(spacingMm, locale)} {t.units.millimeters}
                </strong>
              </div>
              <input
                type="range"
                aria-label={t.parameters.electrodeSpacing}
                data-testid="electrode-spacing-slider"
                min={0.8}
                max={10.0}
                step={0.2}
                disabled={isL0}
                value={spacingCm}
                {...highlightProps('spacing')}
                onChange={(e) => onUpdateConfig({ electrodeSpacingM: Number(e.target.value) / 100 })}
              />
              <CorpusRangeHint
                range={CORPUS_RANGES.electrodeSpacingCm}
                snapLabel={t.parameters.snapMedian}
                disabled={isL0}
                locale={locale}
                onSnapMedian={() =>
                  onUpdateConfig({ electrodeSpacingM: CORPUS_RANGES.electrodeSpacingCm.p50 / 100 })
                }
              />
            </label>

            <label className="slider-field">
              <div className="slider-header">
                <span>{t.parameters.anodeArea}</span>
                <strong>
                  {formatFixedLocale(anodeAreaCm2, 0, locale)} {t.units.squareCm}
                </strong>
              </div>
              <input
                type="range"
                aria-label={t.parameters.anodeArea}
                data-testid="anode-area-slider"
                min={4}
                max={120}
                step={1}
                value={anodeAreaCm2}
                onChange={(e) => onUpdateConfig({ anodeAreaM2: Number(e.target.value) / 10000 })}
              />
              <CorpusRangeHint
                range={CORPUS_RANGES.electrodeAreaCm2}
                snapLabel={t.parameters.snapMedian}
                locale={locale}
                onSnapMedian={() =>
                  onUpdateConfig({ anodeAreaM2: CORPUS_RANGES.electrodeAreaCm2.p50 / 10000 })
                }
              />
            </label>

            <div className={`slider-field ${isL0 ? 'control-disabled' : ''}`}>
              <div className="slider-header">
                <span>{t.parameters.cathodeArea}</span>
                <div className="header-right-inline">
                  <strong>
                    {formatFixedLocale(cathodeAreaCm2, 0, locale)} {t.units.squareCm}
                  </strong>
                  <button
                    type="button"
                    className="btn-snap"
                    data-testid="match-areas-btn"
                    disabled={isL0}
                    onClick={() => onUpdateConfig({ cathodeAreaM2: anodeAreaM2 })}
                  >
                    {t.parameters.matchAnodeArea}
                  </button>
                </div>
              </div>
              <input
                type="range"
                aria-label={t.parameters.cathodeArea}
                data-testid="cathode-area-slider"
                min={4}
                max={120}
                step={1}
                disabled={isL0}
                value={cathodeAreaCm2}
                onChange={(e) => onUpdateConfig({ cathodeAreaM2: Number(e.target.value) / 10000 })}
              />
            </div>

            {/* Independent Porous Anode Geometry (AGENTS.md §3 single-resolver adjustable-domain contract) */}
            {isFixedThicknessAnode ? (
              <div
                className={`anode-fixed-thickness-box ${isL0 ? 'control-disabled' : ''}`}
                data-testid="anode-thickness-fixed-readout"
              >
                <div className="slider-header">
                  <span>{t.parameters.anodeThickness}</span>
                  <strong>
                    {formatFixedLocale(anodeThicknessDomain.referenceThicknessM * 1000, 2, locale)}{' '}
                    {t.units.millimeters}
                  </strong>
                </div>
                <small className="catalog-note" style={{ margin: 0 }}>
                  {anodeThicknessDomain.noteKey
                    ? t.parameters.anodeThicknessFixedNotes[anodeThicknessDomain.noteKey]
                    : anodeThicknessDomain.basisNote}
                </small>
                <div className="porous-badge-row">
                  <span
                    className={`l2-mode-badge ${isL2 ? 'l2-mode-active' : 'l2-mode-geom-only'}`}
                    data-testid="anode-thickness-mode-badge"
                  >
                    {isL0
                      ? t.parameters.anodeThicknessBadgeL0
                      : isL2
                        ? t.parameters.anodeThicknessBadgeL2
                        : t.parameters.anodeThicknessBadgeL1}
                  </span>
                </div>
              </div>
            ) : (
              <div className={`slider-field ${isL0 ? 'control-disabled' : ''}`}>
                <div className="slider-header">
                  <span>{t.parameters.anodeThickness}</span>
                  <strong>
                    {formatFixedLocale(anodeThicknessMm, 1, locale)} {t.units.millimeters}
                  </strong>
                </div>
                <input
                  type="range"
                  aria-label={t.parameters.anodeThickness}
                  data-testid="anode-thickness-slider"
                  min={
                    anodeThicknessDomain.adjustableRangeM
                      ? Number((anodeThicknessDomain.adjustableRangeM[0] * 1000).toFixed(2))
                      : 0.2
                  }
                  max={
                    anodeThicknessDomain.adjustableRangeM
                      ? Number((anodeThicknessDomain.adjustableRangeM[1] * 1000).toFixed(1))
                      : 30.0
                  }
                  step={0.1}
                  disabled={isL0}
                  value={anodeThicknessMm}
                  {...highlightProps('anodeThickness')}
                  onChange={(e) =>
                    onUpdateConfig({ anodeThicknessM: Number(e.target.value) / 1000 })
                  }
                />
                <div className="porous-badge-row">
                  <span
                    className={`l2-mode-badge ${isL2 ? 'l2-mode-active' : 'l2-mode-geom-only'}`}
                    data-testid="anode-thickness-mode-badge"
                  >
                    {isL0
                      ? t.parameters.anodeThicknessBadgeL0
                      : isL2
                        ? t.parameters.anodeThicknessBadgeL2
                        : t.parameters.anodeThicknessBadgeL1}
                  </span>
                </div>
              </div>
            )}

            <div className={`porous-control-block ${isL0 ? 'control-disabled' : ''}`}>
              <span className="field-sub-label">{t.parameters.gapConventionLabel}</span>
              <div
                className="segmented full-width"
                role="group"
                aria-label={t.parameters.gapConventionLabel}
                data-testid="gap-convention-toggle"
              >
                <button
                  type="button"
                  disabled={isL0}
                  data-gap-convention="hold_surface_gap_constant"
                  className={config.gapConvention === 'hold_surface_gap_constant' ? 'active' : ''}
                  aria-pressed={config.gapConvention === 'hold_surface_gap_constant'}
                  onClick={() => onUpdateConfig({ gapConvention: 'hold_surface_gap_constant' })}
                >
                  {t.parameters.gapKeepConstant}
                </button>
                <button
                  type="button"
                  disabled={isL0}
                  data-gap-convention="fixed_chamber_depth"
                  className={config.gapConvention === 'fixed_chamber_depth' ? 'active' : ''}
                  aria-pressed={config.gapConvention === 'fixed_chamber_depth'}
                  onClick={() => onUpdateConfig({ gapConvention: 'fixed_chamber_depth' })}
                >
                  {t.parameters.gapFixedDepth}
                </button>
              </div>
            </div>

            <div className={`porous-control-block ${isL0 ? 'control-disabled' : ''}`}>
              <span className="field-sub-label">{t.parameters.anodeActiveFacesLabel}</span>
              <div
                className="segmented full-width"
                role="group"
                aria-label={t.parameters.anodeActiveFacesLabel}
                data-testid="anode-active-faces-toggle"
              >
                <button
                  type="button"
                  disabled={isL0}
                  className={config.anodeActiveFaces === 1 ? 'active' : ''}
                  aria-pressed={config.anodeActiveFaces === 1}
                  onClick={() => onUpdateConfig({ anodeActiveFaces: 1 })}
                >
                  {t.parameters.anodeActiveFaceOne}
                </button>
                <button
                  type="button"
                  disabled={isL0}
                  className={config.anodeActiveFaces === 2 ? 'active' : ''}
                  aria-pressed={config.anodeActiveFaces === 2}
                  onClick={() => onUpdateConfig({ anodeActiveFaces: 2 })}
                >
                  {t.parameters.anodeActiveFaceTwo}
                </button>
              </div>
            </div>

            <div className={`porous-control-block ${isL0 ? 'control-disabled' : ''}`}>
              <span className="field-sub-label">{t.parameters.anodeCollectorLabel}</span>
              <div
                className="segmented full-width segmented-three"
                role="group"
                aria-label={t.parameters.anodeCollectorLabel}
                data-testid="anode-collector-toggle"
              >
                {ANODE_COLLECTOR_GEOMETRIES.map((geom) => (
                  <button
                    key={geom}
                    type="button"
                    disabled={isL0}
                    className={config.anodeCollectorGeometry === geom ? 'active' : ''}
                    aria-pressed={config.anodeCollectorGeometry === geom}
                    onClick={() => onUpdateConfig({ anodeCollectorGeometry: geom })}
                  >
                    {t.parameters.anodeCollectors[geom]}
                  </button>
                ))}
              </div>
            </div>

            <div
              className={`porous-control-block ${isL0 || isFixedThicknessAnode ? 'control-disabled' : ''}`}
            >
              <span className="field-sub-label">{t.parameters.anodeThicknessStateLabel}</span>
              <div
                className="segmented full-width segmented-three"
                role="group"
                aria-label={t.parameters.anodeThicknessStateLabel}
                data-testid="anode-thickness-state-toggle"
              >
                {ANODE_THICKNESS_STATES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    disabled={isL0 || isFixedThicknessAnode}
                    className={config.anodeThicknessState === st ? 'active' : ''}
                    aria-pressed={config.anodeThicknessState === st}
                    onClick={() => onUpdateConfig({ anodeThicknessState: st })}
                  >
                    {t.parameters.anodeThicknessStates[st]}
                  </button>
                ))}
              </div>
            </div>

            <div className="porous-meta-strip" data-testid="porous-volume-readout">
              <span>
                {t.parameters.liquidVolumeShort}:{' '}
                <strong>{formatFixedLocale(liquidVolumeMl, 1, locale)}</strong> {t.units.milliliters}
              </span>
              <span>
                {t.parameters.materialVolumeShort}:{' '}
                <strong>{formatFixedLocale(materialVolumeMl, 2, locale)}</strong>{' '}
                {t.units.milliliters}
              </span>
              <span>
                {t.parameters.effectiveGapShort}:{' '}
                <strong>{formatFixedLocale(effectiveGapMm, 1, locale)}</strong> {t.units.millimeters}
              </span>
            </div>

            {/* Optional plain-language explanation of projected vs porous area, gap vs depth, and liquid vs solid volume */}
            <details className="provenance-drawer" data-testid="geometry-help-drawer">
              <summary className="provenance-summary">
                <span className="provenance-summary-title">{gg.helpTitle}</span>
              </summary>
              <div className="provenance-body">
                <p className="catalog-note" style={{ margin: 0 }}>
                  {gg.helpProjectedArea}
                </p>
                <p className="catalog-note" style={{ margin: 0 }}>
                  {gg.helpGapVsDepth}
                </p>
                <p className="catalog-note" style={{ margin: 0 }}>
                  {gg.helpLiquidVsSolid}
                </p>
              </div>
            </details>

            <details
              className={`provenance-drawer overrides-drawer ${isL0 ? 'control-disabled' : ''}`}
              data-testid="anode-overrides-drawer"
            >
              <summary className="provenance-summary">
                <span className="provenance-summary-title">
                  {t.parameters.anodePorousOverrides}
                </span>
                <span className="provenance-summary-badges">
                  <span
                    className={`prov-chip ${anodeOverrideCount > 0 ? 'prov-chip-override-active' : ''}`}
                  >
                    {anodeOverrideCount > 0
                      ? `${anodeOverrideCount} ${t.parameters.overridesActiveBadge}`
                      : t.parameters.overridesNoneBadge}
                  </span>
                </span>
              </summary>
              <div className="provenance-body">
                <p className="catalog-note" style={{ marginTop: 0 }}>
                  {t.parameters.overridesDisclaimer}
                </p>

                {/* Anode open porosity */}
                <div className="slider-field compact-subcontrol">
                  <div className="slider-header">
                    <span>{t.parameters.overrideAnodePorosity}</span>
                    <div className="header-right-inline">
                      <strong>{formatFixedLocale(porousProps.porosity, 2, locale)}</strong>
                      {resolvedOverrides.anodePorosity !== undefined && (
                        <button
                          type="button"
                          className="btn-snap"
                          disabled={isL0}
                          onClick={() => onResetOverride('anode.porosity')}
                        >
                          {t.parameters.overridesResetOne}
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type="range"
                    aria-label={t.parameters.overrideAnodePorosity}
                    data-testid="override-anode-porosity"
                    min={0.05}
                    max={0.99}
                    step={0.01}
                    disabled={isL0}
                    value={porousProps.porosity}
                    onChange={(e) => onSetOverride('anode.porosity', Number(e.target.value))}
                  />
                </div>

                {/* Anode pore tortuosity */}
                <div className="slider-field compact-subcontrol">
                  <div className="slider-header">
                    <span>{t.parameters.overrideAnodeTortuosity}</span>
                    <div className="header-right-inline">
                      <strong>{formatFixedLocale(porousProps.tortuosity, 2, locale)}</strong>
                      {resolvedOverrides.anodeTortuosity !== undefined && (
                        <button
                          type="button"
                          className="btn-snap"
                          disabled={isL0}
                          onClick={() => onResetOverride('anode.tortuosity')}
                        >
                          {t.parameters.overridesResetOne}
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type="range"
                    aria-label={t.parameters.overrideAnodeTortuosity}
                    data-testid="override-anode-tortuosity"
                    min={1.0}
                    max={6.0}
                    step={0.1}
                    disabled={isL0}
                    value={Math.min(6.0, porousProps.tortuosity)}
                    onChange={(e) => onSetOverride('anode.tortuosity', Number(e.target.value))}
                  />
                </div>

                {/* Anode volumetric surface area */}
                <div className="slider-field compact-subcontrol">
                  <div className="slider-header">
                    <span>{t.parameters.overrideAnodeVolArea}</span>
                    <div className="header-right-inline">
                      <strong>
                        {formatCompactLocaleNumber(
                          Math.round(porousProps.volumetricAreaM2PerM3),
                          locale
                        )}{' '}
                        {t.units.perMeter}
                      </strong>
                      {resolvedOverrides.anodeVolumetricAreaM2PerM3 !== undefined && (
                        <button
                          type="button"
                          className="btn-snap"
                          disabled={isL0}
                          onClick={() => onResetOverride('anode.volumetricAreaM2PerM3')}
                        >
                          {t.parameters.overridesResetOne}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="slider-header">
                    <span className="muted">
                      [{formatCompactLocaleNumber(volAreaRange[0], locale)}–
                      {formatCompactLocaleNumber(volAreaRange[1], locale)} {t.units.perMeter}, log]
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label={t.parameters.overrideAnodeVolArea}
                    aria-valuetext={`${Math.round(porousProps.volumetricAreaM2PerM3)} ${t.units.perMeter}`}
                    data-testid="override-anode-vol-area"
                    min={Math.log10(volAreaRange[0])}
                    max={Math.log10(volAreaRange[1])}
                    step={0.02}
                    disabled={isL0}
                    value={Math.log10(
                      Math.min(
                        volAreaRange[1],
                        Math.max(volAreaRange[0], porousProps.volumetricAreaM2PerM3)
                      )
                    )}
                    onChange={(e) => {
                      const val = Math.min(
                        volAreaRange[1],
                        Math.max(volAreaRange[0], Math.round(Math.pow(10, Number(e.target.value))))
                      );
                      onSetOverride('anode.volumetricAreaM2PerM3', val);
                    }}
                  />
                </div>

                {/* Effective solid conductivity */}
                <div className="slider-field compact-subcontrol">
                  <div className="slider-header">
                    <span>{t.parameters.overrideAnodeConductivity}</span>
                    <div className="header-right-inline">
                      <strong>
                        {formatCompactLocaleNumber(porousProps.effectiveConductivitySPerM, locale)}{' '}
                        {t.units.siemensPerM}
                      </strong>
                      {resolvedOverrides.anodeEffectiveConductivitySPerM !== undefined && (
                        <button
                          type="button"
                          className="btn-snap"
                          disabled={isL0}
                          onClick={() => onResetOverride('anode.effectiveConductivitySPerM')}
                        >
                          {t.parameters.overridesResetOne}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="slider-header">
                    <span className="muted">
                      [{formatCompactLocaleNumber(effCondRange[0], locale)}–
                      {formatCompactLocaleNumber(effCondRange[1], locale)} {t.units.siemensPerM},
                      log]
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label={t.parameters.overrideAnodeConductivity}
                    aria-valuetext={`${formatCompactLocaleNumber(porousProps.effectiveConductivitySPerM, locale)} ${t.units.siemensPerM}`}
                    data-testid="override-anode-conductivity"
                    min={Math.log10(effCondRange[0])}
                    max={Math.log10(effCondRange[1])}
                    step={0.02}
                    disabled={isL0}
                    value={Math.log10(
                      Math.min(
                        effCondRange[1],
                        Math.max(effCondRange[0], porousProps.effectiveConductivitySPerM)
                      )
                    )}
                    onChange={(e) => {
                      const raw = Math.pow(10, Number(e.target.value));
                      const rounded = Number(raw.toPrecision(3));
                      const val = Math.min(effCondRange[1], Math.max(effCondRange[0], rounded));
                      onSetOverride('anode.effectiveConductivitySPerM', val);
                    }}
                  />
                </div>

                {/* Substrate diffusivity */}
                <div className="slider-field compact-subcontrol">
                  <div className="slider-header">
                    <span>{t.parameters.overrideAnodeDiffusivity}</span>
                    <div className="header-right-inline">
                      <strong>
                        {formatFixedLocale(porousProps.substrateDiffusivityM2PerS * 1e9, 2, locale)}{' '}
                        ×10⁻⁹ m²/s
                      </strong>
                      {resolvedOverrides.anodeSubstrateDiffusivityM2PerS !== undefined && (
                        <button
                          type="button"
                          className="btn-snap"
                          disabled={isL0}
                          onClick={() => onResetOverride('anode.substrateDiffusivityM2PerS')}
                        >
                          {t.parameters.overridesResetOne}
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type="range"
                    aria-label={t.parameters.overrideAnodeDiffusivity}
                    data-testid="override-anode-diffusivity"
                    min={0.05}
                    max={3.0}
                    step={0.05}
                    disabled={isL0}
                    value={Math.min(
                      3.0,
                      Math.max(0.05, porousProps.substrateDiffusivityM2PerS * 1e9)
                    )}
                    onChange={(e) =>
                      onSetOverride(
                        'anode.substrateDiffusivityM2PerS',
                        Number(e.target.value) * 1e-9
                      )
                    }
                  />
                </div>
              </div>
            </details>
          </div>

          <label className={`checkbox-row ${isL0 ? 'control-disabled' : ''}`}>
            <input
              type="checkbox"
              disabled={isL0}
              checked={config.deriveInternalResistance}
              onChange={(e) => onUpdateConfig({ deriveInternalResistance: e.target.checked })}
            />
            <span>
              {t.parameters.deriveResistance} (
              {formatFixedLocale(snapshot.outputs.effectiveInternalResistanceOhm, 1, locale)}{' '}
              {t.units.ohms})
            </span>
          </label>

          {!isL0 && !config.deriveInternalResistance && (
            <label className="slider-field">
              <div className="slider-header">
                <span>{t.parameters.manualInternalResistance}</span>
                <strong>
                  {Math.round(config.internalResistanceOhm)} {t.units.ohms}
                </strong>
              </div>
              <input
                type="range"
                data-testid="manual-r-int-slider"
                min={5}
                max={500}
                step={5}
                value={config.internalResistanceOhm}
                onChange={(e) => onUpdateConfig({ internalResistanceOhm: Number(e.target.value) })}
              />
            </label>
          )}
        </>
      )}
    </section>
  );
}
