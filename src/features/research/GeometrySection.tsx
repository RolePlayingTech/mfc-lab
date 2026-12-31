import { type KeyboardEvent, useState } from 'react';
import { MOBILE_COPY } from '../../app/mobileCopy.ts';
import { CORPUS_RANGES } from '../../data/catalogs/corpusRanges.ts';
import {
  type AnodeThicknessDomain,
  isAnodeMaterialCompressible,
} from '../../data/catalogs/materials.ts';
import { formatCompactLocaleNumber, formatFixedLocale } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import {
  CATHODE_RESEARCH_OVERRIDE_SPECS,
  type CathodeResearchOverridePath,
  computeGeometryVolumeM3,
  type resolveAnodePorousProperties,
  type resolveResearchOverrides,
} from '../../simulation/engine.ts';
import {
  CHAMBER_DEPTH_MAX_M,
  CHAMBER_DEPTH_MIN_M,
  CHAMBER_DIM_MAX_M,
  CHAMBER_DIM_MIN_M,
  ELECTRODE_AREA_ORDINARY_MAX_M2,
  ELECTRODE_AREA_ORDINARY_MIN_M2,
  normalizeOperationalAnodeThicknessState,
  ORDINARY_SPACING_MAX_M,
  ORDINARY_SPACING_MIN_M,
  resolveReactorGeometry,
} from '../../simulation/geometryResolver.ts';
import {
  ANODE_COLLECTOR_GEOMETRIES,
  type SimulationConfig,
  type SimulationSnapshot,
} from '../../simulation/types.ts';
import { CorpusRangeHint } from './CorpusRangeHint.tsx';
import {
  formatCollapsedGeometrySummary,
  formatMillimetresCompact,
  type GeometryHighlightDimension,
} from './geometryUiHelpers.ts';

const CHAMBER_DIM_MIN_CM = CHAMBER_DIM_MIN_M * 100; // 1 cm
const CHAMBER_DIM_MAX_CM = CHAMBER_DIM_MAX_M * 100; // 60 cm
const CHAMBER_DEPTH_MIN_CM = CHAMBER_DEPTH_MIN_M * 100; // 0.5 cm
const CHAMBER_DEPTH_MAX_CM = CHAMBER_DEPTH_MAX_M * 100; // 50 cm
const SPACING_MIN_MM = ORDINARY_SPACING_MIN_M * 1000; // 1 mm
const SPACING_MAX_MM = ORDINARY_SPACING_MAX_M * 1000; // 100 mm
const AREA_MIN_CM2 = ELECTRODE_AREA_ORDINARY_MIN_M2 * 1e4; // 2 cm²
const AREA_MAX_CM2 = ELECTRODE_AREA_ORDINARY_MAX_M2 * 1e4; // 500 cm²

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
  /** Interactive 3D/2D dimension highlighting callback (#63/#60). */
  readonly onHighlightDimension?: (dim: GeometryHighlightDimension | null) => void;
  readonly t: TranslationDictionary;
  readonly locale: Locale;
}

type NumericFieldKey = 'width' | 'height' | 'depth' | 'spacing' | 'anodeArea' | 'cathodeArea';

function mergeGeometryDraft(
  base: SimulationConfig,
  draft: Partial<SimulationConfig> | null
): SimulationConfig {
  if (!draft) return base;
  const mergedGeometry = draft.geometry
    ? { ...base.geometry, ...draft.geometry }
    : base.geometry;
  return {
    ...base,
    ...draft,
    geometry: mergedGeometry,
    ...(draft.geometry && draft.anodeVolumeM3 === undefined
      ? { anodeVolumeM3: computeGeometryVolumeM3(mergedGeometry) }
      : {}),
  };
}

function roundInputDisplay(val: number, decimals = 1): string {
  if (!Number.isFinite(val)) return '';
  const factor = Math.pow(10, decimals);
  const rounded = Math.round(val * factor) / factor;
  return String(rounded);
}

/**
 * Reactor Geometry panel organized into **Reactor chamber / Komora reaktora**
 * and **Electrodes / Elektrody** sub-groups (Issues #64 Part A, #63, #60, #33).
 *
 * - Single canonical geometry resolver (`resolveReactorGeometry`) across chamber dims,
 *   1–100 mm spacing (0.1 mm precision), 2–500 cm² areas, fit validation, and 2-state
 *   Uncompressed/Compressed compression for compressible porous anodes only.
 * - Keeps invalid intermediate edits locally editable without dispatching invalid
 *   configs to the worker, displaying clear localized fit errors & 1-click recovery.
 * - Wires live 3D/2D dimension highlighting (`width`/`height`/`depth`/`spacing`/`anodeThickness`).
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
  anodeAreaM2: _anodeAreaM2Prop,
  cathodeAreaM2: _cathodeAreaM2Prop,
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

  const draftContextKey = `${config.topology}|${config.anodeMaterialId}|${config.geometry.shape}`;
  const [draftState, setDraftState] = useState<{
    contextKey: string;
    patch: Partial<SimulationConfig>;
  } | null>(null);
  const [focusedDim, setFocusedDim] = useState<GeometryHighlightDimension | null>(null);
  const [activeNumericDraft, setActiveNumericDraft] = useState<{
    field: NumericFieldKey;
    raw: string;
  } | null>(null);

  const pendingDraft =
    draftState && draftState.contextKey === draftContextKey ? draftState.patch : null;

  const effectiveConfig = mergeGeometryDraft(config, pendingDraft);
  const resolvedGeo = resolveReactorGeometry(effectiveConfig);

  const isCylindrical = effectiveConfig.geometry.shape === 'cylindrical';
  const isFixedChamberDepth = effectiveConfig.gapConvention === 'fixed_chamber_depth';
  const isFixedThicknessAnode = !anodeThicknessDomain.adjustable;
  const isCompressibleAnode = isAnodeMaterialCompressible(
    effectiveConfig.anodeMaterialId,
    effectiveConfig.customAnodeProfile
  );
  const operationalCompression = normalizeOperationalAnodeThicknessState(
    effectiveConfig.anodeThicknessState
  );

  const widthCm = effectiveConfig.geometry.widthM * 100;
  const heightCm = effectiveConfig.geometry.heightM * 100;
  const depthCm = effectiveConfig.geometry.depthM * 100;
  const anodeAreaCm2 = resolvedGeo.anodeAreaM2 * 1e4;
  const cathodeAreaCm2 = resolvedGeo.cathodeAreaM2 * 1e4;
  const maxAnodeAreaCm2 = resolvedGeo.maxFeasibleAnodeAreaM2 * 1e4;
  const maxCathodeAreaCm2 = resolvedGeo.maxFeasibleCathodeAreaM2 * 1e4;
  const spacingMm = effectiveConfig.electrodeSpacingM * 1000;
  const anodeThicknessMm = resolvedGeo.nominalAnodeThicknessM * 1000;
  const effectiveAnodeThicknessMm = resolvedGeo.effectiveAnodeThicknessM * 1000;

  const nominalVolumeMl = resolvedGeo.nominalChamberVolumeM3 * 1e6;
  const liquidVolumeMl =
    pendingDraft === null
      ? snapshot.anodeLiquidWorkingVolumeM3 * 1e6
      : resolvedGeo.anodeLiquidWorkingVolumeM3 * 1e6;
  const materialVolumeMl =
    pendingDraft === null
      ? snapshot.anodeMaterialVolumeM3 * 1e6
      : resolvedGeo.anodeMaterialVolumeM3 * 1e6;
  const effectiveGapMm =
    pendingDraft === null
      ? snapshot.effectiveSurfaceGapM * 1000
      : resolvedGeo.effectiveSurfaceGapM * 1000;

  const volAreaRange = CATHODE_RESEARCH_OVERRIDE_SPECS['anode.volumetricAreaM2PerM3'].validRange;
  const effCondRange =
    CATHODE_RESEARCH_OVERRIDE_SPECS['anode.effectiveConductivitySPerM'].validRange;

  const collapsedSummary = formatCollapsedGeometrySummary({
    effectiveLiquidVolumeMl: snapshot.anodeLiquidWorkingVolumeM3 * 1e6,
    effectiveGapMm: snapshot.effectiveSurfaceGapM * 1000,
    requestedGapMm: config.electrodeSpacingM * 1000,
    isLiveUpdating,
    updatingLabel: mc.stickyKpi.updatingLive,
    locale,
    t,
  });

  const applyGeometryPatch = (patch: Partial<SimulationConfig>) => {
    const nextDraft: Partial<SimulationConfig> = {
      ...(pendingDraft ?? {}),
      ...patch,
      ...(patch.geometry || pendingDraft?.geometry
        ? {
            geometry: {
              ...config.geometry,
              ...(pendingDraft?.geometry ?? {}),
              ...(patch.geometry ?? {}),
            },
          }
        : {}),
    };
    const candidate = mergeGeometryDraft(config, nextDraft);
    const check = resolveReactorGeometry(candidate);
    if (check.isPhysicallyValid) {
      setDraftState(null);
      onUpdateConfig(nextDraft);
    } else {
      setDraftState({ contextKey: draftContextKey, patch: nextDraft });
    }
  };

  const handleRestoreValidGeometry = () => {
    setDraftState(null);
    setActiveNumericDraft(null);
  };

  const highlightProps = (dim: GeometryHighlightDimension) =>
    onHighlightDimension
      ? {
          onFocus: () => {
            setFocusedDim(dim);
            onHighlightDimension(dim);
          },
          onBlur: () => {
            setFocusedDim((prev) => (prev === dim ? null : prev));
            onHighlightDimension(null);
          },
          onPointerEnter: () => onHighlightDimension(dim),
          onPointerLeave: () => onHighlightDimension(focusedDim),
          onPointerDown: () => onHighlightDimension(dim),
        }
      : {};

  const getNumericValue = (field: NumericFieldKey, currentDisplay: string): string =>
    activeNumericDraft?.field === field ? activeNumericDraft.raw : currentDisplay;

  const commitNumericField = (
    raw: string,
    minVal: number,
    maxVal: number,
    onValid: (num: number) => void
  ) => {
    const trimmed = raw.trim().replace(',', '.');
    if (trimmed.length > 0) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed)) {
        const clamped = Math.min(maxVal, Math.max(minVal, parsed));
        onValid(clamped);
      }
    }
    setActiveNumericDraft(null);
  };

  const numericFieldProps = (
    field: NumericFieldKey,
    currentDisplay: string,
    minVal: number,
    maxVal: number,
    onValid: (num: number) => void,
    dim?: GeometryHighlightDimension
  ) => ({
    value: getNumericValue(field, currentDisplay),
    onFocus: () => {
      setActiveNumericDraft({ field, raw: currentDisplay });
      if (dim && onHighlightDimension) {
        setFocusedDim(dim);
        onHighlightDimension(dim);
      }
    },
    onBlur: () => {
      const raw =
        activeNumericDraft?.field === field ? activeNumericDraft.raw : currentDisplay;
      commitNumericField(raw, minVal, maxVal, onValid);
      if (dim && onHighlightDimension) {
        setFocusedDim((prev) => (prev === dim ? null : prev));
        onHighlightDimension(null);
      }
    },
    onPointerEnter: dim && onHighlightDimension ? () => onHighlightDimension(dim) : undefined,
    onPointerLeave: dim && onHighlightDimension ? () => onHighlightDimension(focusedDim) : undefined,
    onPointerDown: dim && onHighlightDimension ? () => onHighlightDimension(dim) : undefined,
    onChange: (e: { target: { value: string } }) => {
      const raw = e.target.value;
      setActiveNumericDraft({ field, raw });
      const trimmed = raw.trim().replace(',', '.');
      if (trimmed.length === 0 || trimmed.endsWith('.')) return;
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed) && parsed >= minVal && parsed <= maxVal) {
        onValid(parsed);
      }
    },
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        const raw =
          activeNumericDraft?.field === field ? activeNumericDraft.raw : currentDisplay;
        commitNumericField(raw, minVal, maxVal, onValid);
      }
    },
  });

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
          {/* Physical fit validation errors & warnings from canonical resolveReactorGeometry (#63) */}
          {resolvedGeo.errors.length > 0 && (
            <div
              className="geometry-fit-alert geometry-fit-alert-error"
              role="alert"
              data-testid="geometry-fit-errors"
            >
              <div className="geometry-fit-alert-head">
                <strong>{gg.fitErrorsTitle}</strong>
                {pendingDraft !== null && (
                  <button
                    type="button"
                    className="btn-snap"
                    data-testid="geometry-restore-valid-btn"
                    onClick={handleRestoreValidGeometry}
                  >
                    {gg.restoreValidGeometry}
                  </button>
                )}
              </div>
              <ul className="geometry-fit-list">
                {resolvedGeo.errors.map((issue) => (
                  <li key={issue.code} data-fit-code={issue.code}>
                    {gg.fitIssueMessages[issue.code]}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {resolvedGeo.warnings.length > 0 && (
            <div
              className="geometry-fit-alert geometry-fit-alert-warn"
              role="status"
              data-testid="geometry-fit-warnings"
            >
              <ul className="geometry-fit-list">
                {resolvedGeo.warnings.map((issue) => (
                  <li key={issue.code} data-fit-code={issue.code}>
                    {gg.fitIssueMessages[issue.code]}
                  </li>
                ))}
              </ul>
            </div>
          )}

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
                  <div className="slider-field">
                    <div className="slider-header">
                      <span>{gg.chamberDiameter}</span>
                      <strong>
                        {formatFixedLocale(widthCm, 1, locale)} {t.units.centimeters}
                      </strong>
                    </div>
                    <div className="slider-numeric-row">
                      <input
                        type="range"
                        aria-label={gg.chamberDiameter}
                        data-testid="chamber-width-slider"
                        min={CHAMBER_DIM_MIN_CM}
                        max={CHAMBER_DIM_MAX_CM}
                        step={0.5}
                        disabled={isL0}
                        value={widthCm}
                        {...highlightProps('width')}
                        onChange={(e) =>
                          applyGeometryPatch({
                            geometry: {
                              ...effectiveConfig.geometry,
                              widthM: Number(e.target.value) / 100,
                            },
                          })
                        }
                      />
                      <div className="compact-num-wrap">
                        <input
                          type="number"
                          className="compact-num-input"
                          aria-label={`${gg.exactValueAriaPrefix} ${gg.chamberDiameter}`}
                          data-testid="chamber-width-input"
                          min={CHAMBER_DIM_MIN_CM}
                          max={CHAMBER_DIM_MAX_CM}
                          step={0.1}
                          disabled={isL0}
                          {...numericFieldProps(
                            'width',
                            roundInputDisplay(widthCm, 1),
                            CHAMBER_DIM_MIN_CM,
                            CHAMBER_DIM_MAX_CM,
                            (cm) =>
                              applyGeometryPatch({
                                geometry: {
                                  ...effectiveConfig.geometry,
                                  widthM: cm / 100,
                                },
                              }),
                            'width'
                          )}
                        />
                        <span className="compact-num-unit" aria-hidden="true">
                          {t.units.centimeters}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="slider-field">
                    <div className="slider-header">
                      <span>
                        {t.parameters.chamberHeight}{' '}
                        <span className="geometry-axis-hint">({gg.heightAxisHint})</span>
                      </span>
                      <strong>
                        {formatFixedLocale(heightCm, 1, locale)} {t.units.centimeters}
                      </strong>
                    </div>
                    <div className="slider-numeric-row">
                      <input
                        type="range"
                        aria-label={t.parameters.chamberHeight}
                        data-testid="chamber-height-slider"
                        min={CHAMBER_DIM_MIN_CM}
                        max={CHAMBER_DIM_MAX_CM}
                        step={0.5}
                        disabled={isL0}
                        value={heightCm}
                        {...highlightProps('height')}
                        onChange={(e) =>
                          applyGeometryPatch({
                            geometry: {
                              ...effectiveConfig.geometry,
                              heightM: Number(e.target.value) / 100,
                            },
                          })
                        }
                      />
                      <div className="compact-num-wrap">
                        <input
                          type="number"
                          className="compact-num-input"
                          aria-label={`${gg.exactValueAriaPrefix} ${t.parameters.chamberHeight}`}
                          data-testid="chamber-height-input"
                          min={CHAMBER_DIM_MIN_CM}
                          max={CHAMBER_DIM_MAX_CM}
                          step={0.1}
                          disabled={isL0}
                          {...numericFieldProps(
                            'height',
                            roundInputDisplay(heightCm, 1),
                            CHAMBER_DIM_MIN_CM,
                            CHAMBER_DIM_MAX_CM,
                            (cm) =>
                              applyGeometryPatch({
                                geometry: {
                                  ...effectiveConfig.geometry,
                                  heightM: cm / 100,
                                },
                              }),
                            'height'
                          )}
                        />
                        <span className="compact-num-unit" aria-hidden="true">
                          {t.units.centimeters}
                        </span>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="slider-field">
                    <div className="slider-header">
                      <span>
                        {t.parameters.chamberWidth}{' '}
                        <span className="geometry-axis-hint">({gg.widthAxisHint})</span>
                      </span>
                      <strong>
                        {formatFixedLocale(widthCm, 1, locale)} {t.units.centimeters}
                      </strong>
                    </div>
                    <div className="slider-numeric-row">
                      <input
                        type="range"
                        aria-label={t.parameters.chamberWidth}
                        data-testid="chamber-width-slider"
                        min={CHAMBER_DIM_MIN_CM}
                        max={CHAMBER_DIM_MAX_CM}
                        step={0.5}
                        disabled={isL0}
                        value={widthCm}
                        {...highlightProps('width')}
                        onChange={(e) =>
                          applyGeometryPatch({
                            geometry: {
                              ...effectiveConfig.geometry,
                              widthM: Number(e.target.value) / 100,
                            },
                          })
                        }
                      />
                      <div className="compact-num-wrap">
                        <input
                          type="number"
                          className="compact-num-input"
                          aria-label={`${gg.exactValueAriaPrefix} ${t.parameters.chamberWidth}`}
                          data-testid="chamber-width-input"
                          min={CHAMBER_DIM_MIN_CM}
                          max={CHAMBER_DIM_MAX_CM}
                          step={0.1}
                          disabled={isL0}
                          {...numericFieldProps(
                            'width',
                            roundInputDisplay(widthCm, 1),
                            CHAMBER_DIM_MIN_CM,
                            CHAMBER_DIM_MAX_CM,
                            (cm) =>
                              applyGeometryPatch({
                                geometry: {
                                  ...effectiveConfig.geometry,
                                  widthM: cm / 100,
                                },
                              }),
                            'width'
                          )}
                        />
                        <span className="compact-num-unit" aria-hidden="true">
                          {t.units.centimeters}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="slider-field">
                    <div className="slider-header">
                      <span>
                        {t.parameters.chamberHeight}{' '}
                        <span className="geometry-axis-hint">({gg.heightAxisHint})</span>
                      </span>
                      <strong>
                        {formatFixedLocale(heightCm, 1, locale)} {t.units.centimeters}
                      </strong>
                    </div>
                    <div className="slider-numeric-row">
                      <input
                        type="range"
                        aria-label={t.parameters.chamberHeight}
                        data-testid="chamber-height-slider"
                        min={CHAMBER_DIM_MIN_CM}
                        max={CHAMBER_DIM_MAX_CM}
                        step={0.5}
                        disabled={isL0}
                        value={heightCm}
                        {...highlightProps('height')}
                        onChange={(e) =>
                          applyGeometryPatch({
                            geometry: {
                              ...effectiveConfig.geometry,
                              heightM: Number(e.target.value) / 100,
                            },
                          })
                        }
                      />
                      <div className="compact-num-wrap">
                        <input
                          type="number"
                          className="compact-num-input"
                          aria-label={`${gg.exactValueAriaPrefix} ${t.parameters.chamberHeight}`}
                          data-testid="chamber-height-input"
                          min={CHAMBER_DIM_MIN_CM}
                          max={CHAMBER_DIM_MAX_CM}
                          step={0.1}
                          disabled={isL0}
                          {...numericFieldProps(
                            'height',
                            roundInputDisplay(heightCm, 1),
                            CHAMBER_DIM_MIN_CM,
                            CHAMBER_DIM_MAX_CM,
                            (cm) =>
                              applyGeometryPatch({
                                geometry: {
                                  ...effectiveConfig.geometry,
                                  heightM: cm / 100,
                                },
                              }),
                            'height'
                          )}
                        />
                        <span className="compact-num-unit" aria-hidden="true">
                          {t.units.centimeters}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="slider-field">
                    <div className="slider-header">
                      <span>
                        {t.parameters.chamberDepth}{' '}
                        <span className="geometry-axis-hint">({gg.depthAxisHint})</span>
                      </span>
                      <strong>
                        {formatFixedLocale(depthCm, 1, locale)} {t.units.centimeters}
                      </strong>
                    </div>
                    <div className="slider-numeric-row">
                      <input
                        type="range"
                        aria-label={t.parameters.chamberDepth}
                        data-testid="chamber-depth-slider"
                        min={CHAMBER_DEPTH_MIN_CM}
                        max={CHAMBER_DEPTH_MAX_CM}
                        step={0.5}
                        disabled={isL0}
                        value={depthCm}
                        {...highlightProps('depth')}
                        onChange={(e) =>
                          applyGeometryPatch({
                            geometry: {
                              ...effectiveConfig.geometry,
                              depthM: Number(e.target.value) / 100,
                            },
                          })
                        }
                      />
                      <div className="compact-num-wrap">
                        <input
                          type="number"
                          className="compact-num-input"
                          aria-label={`${gg.exactValueAriaPrefix} ${t.parameters.chamberDepth}`}
                          data-testid="chamber-depth-input"
                          min={CHAMBER_DEPTH_MIN_CM}
                          max={CHAMBER_DEPTH_MAX_CM}
                          step={0.1}
                          disabled={isL0}
                          {...numericFieldProps(
                            'depth',
                            roundInputDisplay(depthCm, 1),
                            CHAMBER_DEPTH_MIN_CM,
                            CHAMBER_DEPTH_MAX_CM,
                            (cm) =>
                              applyGeometryPatch({
                                geometry: {
                                  ...effectiveConfig.geometry,
                                  depthM: cm / 100,
                                },
                              }),
                            'depth'
                          )}
                        />
                        <span className="compact-num-unit" aria-hidden="true">
                          {t.units.centimeters}
                        </span>
                      </div>
                    </div>
                  </div>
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

            <div
              className={`slider-field ${isL0 || isFixedChamberDepth ? 'control-disabled' : ''}`}
            >
              <div className="slider-header">
                <span>
                  {t.parameters.electrodeSpacing}{' '}
                  <span className="geometry-axis-hint">({gg.spacingHint})</span>
                </span>
                <strong>
                  {formatMillimetresCompact(
                    isFixedChamberDepth ? effectiveGapMm : spacingMm,
                    locale
                  )}{' '}
                  {t.units.millimeters}
                </strong>
              </div>
              <div className="slider-numeric-row">
                <input
                  type="range"
                  aria-label={t.parameters.electrodeSpacing}
                  aria-valuetext={`${formatMillimetresCompact(isFixedChamberDepth ? effectiveGapMm : spacingMm, locale)} ${t.units.millimeters}`}
                  data-testid="electrode-spacing-slider"
                  min={SPACING_MIN_MM}
                  max={SPACING_MAX_MM}
                  step={0.1}
                  disabled={isL0 || isFixedChamberDepth}
                  value={Math.min(
                    SPACING_MAX_MM,
                    Math.max(
                      SPACING_MIN_MM,
                      Math.round((isFixedChamberDepth ? effectiveGapMm : spacingMm) * 10) / 10
                    )
                  )}
                  {...highlightProps('spacing')}
                  onChange={(e) =>
                    applyGeometryPatch({ electrodeSpacingM: Number(e.target.value) / 1000 })
                  }
                />
                <div className="compact-num-wrap">
                  <input
                    type="number"
                    className="compact-num-input"
                    aria-label={`${gg.exactValueAriaPrefix} ${t.parameters.electrodeSpacing}`}
                    data-testid="electrode-spacing-input"
                    min={SPACING_MIN_MM}
                    max={SPACING_MAX_MM}
                    step={0.1}
                    disabled={isL0 || isFixedChamberDepth}
                    {...numericFieldProps(
                      'spacing',
                      roundInputDisplay(isFixedChamberDepth ? effectiveGapMm : spacingMm, 1),
                      SPACING_MIN_MM,
                      SPACING_MAX_MM,
                      (mm) => applyGeometryPatch({ electrodeSpacingM: mm / 1000 }),
                      'spacing'
                    )}
                  />
                  <span className="compact-num-unit" aria-hidden="true">
                    {t.units.millimeters}
                  </span>
                </div>
              </div>
              {isFixedChamberDepth ? (
                <small className="catalog-note" data-testid="fixed-depth-spacing-note">
                  {gg.fixedDepthDerivedSpacingNote}
                </small>
              ) : (
                <CorpusRangeHint
                  range={CORPUS_RANGES.electrodeSpacingCm}
                  snapLabel={t.parameters.snapMedian}
                  disabled={isL0}
                  locale={locale}
                  onSnapMedian={() =>
                    applyGeometryPatch({
                      electrodeSpacingM: CORPUS_RANGES.electrodeSpacingCm.p50 / 100,
                    })
                  }
                />
              )}
            </div>

            <div className="slider-field">
              <div className="slider-header">
                <span>
                  {t.parameters.anodeArea}
                  {resolvedGeo.anodeIsPlanarFootprint && (
                    <>
                      {' '}
                      <span className="geometry-axis-hint">
                        ({gg.maxFaceAreaHint}{' '}
                        {formatFixedLocale(maxAnodeAreaCm2, 0, locale)} {t.units.squareCm})
                      </span>
                    </>
                  )}
                </span>
                <strong>
                  {formatFixedLocale(anodeAreaCm2, anodeAreaCm2 < 10 ? 1 : 0, locale)}{' '}
                  {t.units.squareCm}
                </strong>
              </div>
              <div className="slider-numeric-row">
                <input
                  type="range"
                  aria-label={t.parameters.anodeArea}
                  data-testid="anode-area-slider"
                  min={AREA_MIN_CM2}
                  max={AREA_MAX_CM2}
                  step={1}
                  value={anodeAreaCm2}
                  onChange={(e) =>
                    applyGeometryPatch({ anodeAreaM2: Number(e.target.value) / 10000 })
                  }
                />
                <div className="compact-num-wrap">
                  <input
                    type="number"
                    className="compact-num-input"
                    aria-label={`${gg.exactValueAriaPrefix} ${t.parameters.anodeArea}`}
                    data-testid="anode-area-input"
                    min={AREA_MIN_CM2}
                    max={AREA_MAX_CM2}
                    step={0.5}
                    {...numericFieldProps(
                      'anodeArea',
                      roundInputDisplay(anodeAreaCm2, 1),
                      AREA_MIN_CM2,
                      AREA_MAX_CM2,
                      (cm2) => applyGeometryPatch({ anodeAreaM2: cm2 / 10000 })
                    )}
                  />
                  <span className="compact-num-unit" aria-hidden="true">
                    {t.units.squareCm}
                  </span>
                </div>
              </div>
              <CorpusRangeHint
                range={CORPUS_RANGES.electrodeAreaCm2}
                snapLabel={t.parameters.snapMedian}
                locale={locale}
                onSnapMedian={() =>
                  applyGeometryPatch({ anodeAreaM2: CORPUS_RANGES.electrodeAreaCm2.p50 / 10000 })
                }
              />
            </div>

            <div className={`slider-field ${isL0 ? 'control-disabled' : ''}`}>
              <div className="slider-header">
                <span>
                  {t.parameters.cathodeArea}
                  {resolvedGeo.cathodeIsPlanarFootprint && (
                    <>
                      {' '}
                      <span className="geometry-axis-hint">
                        ({gg.maxFaceAreaHint}{' '}
                        {formatFixedLocale(maxCathodeAreaCm2, 0, locale)} {t.units.squareCm})
                      </span>
                    </>
                  )}
                </span>
                <div className="header-right-inline">
                  <strong>
                    {formatFixedLocale(cathodeAreaCm2, cathodeAreaCm2 < 10 ? 1 : 0, locale)}{' '}
                    {t.units.squareCm}
                  </strong>
                  <button
                    type="button"
                    className="btn-snap"
                    data-testid="match-areas-btn"
                    disabled={isL0}
                    onClick={() => applyGeometryPatch({ cathodeAreaM2: resolvedGeo.anodeAreaM2 })}
                  >
                    {t.parameters.matchAnodeArea}
                  </button>
                </div>
              </div>
              <div className="slider-numeric-row">
                <input
                  type="range"
                  aria-label={t.parameters.cathodeArea}
                  data-testid="cathode-area-slider"
                  min={AREA_MIN_CM2}
                  max={AREA_MAX_CM2}
                  step={1}
                  disabled={isL0}
                  value={cathodeAreaCm2}
                  onChange={(e) =>
                    applyGeometryPatch({ cathodeAreaM2: Number(e.target.value) / 10000 })
                  }
                />
                <div className="compact-num-wrap">
                  <input
                    type="number"
                    className="compact-num-input"
                    aria-label={`${gg.exactValueAriaPrefix} ${t.parameters.cathodeArea}`}
                    data-testid="cathode-area-input"
                    min={AREA_MIN_CM2}
                    max={AREA_MAX_CM2}
                    step={0.5}
                    disabled={isL0}
                    {...numericFieldProps(
                      'cathodeArea',
                      roundInputDisplay(cathodeAreaCm2, 1),
                      AREA_MIN_CM2,
                      AREA_MAX_CM2,
                      (cm2) => applyGeometryPatch({ cathodeAreaM2: cm2 / 10000 })
                    )}
                  />
                  <span className="compact-num-unit" aria-hidden="true">
                    {t.units.squareCm}
                  </span>
                </div>
              </div>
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
                    {resolvedGeo.anodeCompressedActive
                      ? `${formatFixedLocale(effectiveAnodeThicknessMm, 1, locale)} ${t.units.millimeters} (${t.parameters.anodeNominalSuffix} ${formatFixedLocale(anodeThicknessMm, 1, locale)} ${t.units.millimeters})`
                      : `${formatFixedLocale(anodeThicknessMm, 1, locale)} ${t.units.millimeters}`}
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
                    applyGeometryPatch({ anodeThicknessM: Number(e.target.value) / 1000 })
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
                  className={
                    effectiveConfig.gapConvention === 'hold_surface_gap_constant' ? 'active' : ''
                  }
                  aria-pressed={effectiveConfig.gapConvention === 'hold_surface_gap_constant'}
                  onClick={() =>
                    applyGeometryPatch({ gapConvention: 'hold_surface_gap_constant' })
                  }
                >
                  {t.parameters.gapKeepConstant}
                </button>
                <button
                  type="button"
                  disabled={isL0}
                  data-gap-convention="fixed_chamber_depth"
                  className={effectiveConfig.gapConvention === 'fixed_chamber_depth' ? 'active' : ''}
                  aria-pressed={effectiveConfig.gapConvention === 'fixed_chamber_depth'}
                  onClick={() => applyGeometryPatch({ gapConvention: 'fixed_chamber_depth' })}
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
                  className={effectiveConfig.anodeActiveFaces === 1 ? 'active' : ''}
                  aria-pressed={effectiveConfig.anodeActiveFaces === 1}
                  onClick={() => applyGeometryPatch({ anodeActiveFaces: 1 })}
                >
                  {t.parameters.anodeActiveFaceOne}
                </button>
                <button
                  type="button"
                  disabled={isL0}
                  className={effectiveConfig.anodeActiveFaces === 2 ? 'active' : ''}
                  aria-pressed={effectiveConfig.anodeActiveFaces === 2}
                  onClick={() => applyGeometryPatch({ anodeActiveFaces: 2 })}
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
                    className={effectiveConfig.anodeCollectorGeometry === geom ? 'active' : ''}
                    aria-pressed={effectiveConfig.anodeCollectorGeometry === geom}
                    onClick={() => applyGeometryPatch({ anodeCollectorGeometry: geom })}
                  >
                    {t.parameters.anodeCollectors[geom]}
                  </button>
                ))}
              </div>
            </div>

            {/* Simplified 2-state Uncompressed / Compressed toggle shown ONLY for compressible felt/foam (#60, #64) */}
            {isCompressibleAnode && (
              <div className={`porous-control-block ${isL0 ? 'control-disabled' : ''}`}>
                <span className="field-sub-label">{t.parameters.anodeThicknessStateLabel}</span>
                <div
                  className="segmented full-width"
                  role="group"
                  aria-label={t.parameters.anodeThicknessStateLabel}
                  data-testid="anode-thickness-state-toggle"
                >
                  <button
                    type="button"
                    disabled={isL0}
                    data-compression-state="uncompressed"
                    className={operationalCompression === 'uncompressed' ? 'active' : ''}
                    aria-pressed={operationalCompression === 'uncompressed'}
                    onClick={() =>
                      applyGeometryPatch({ anodeThicknessState: 'wet_uncompressed' })
                    }
                  >
                    {t.parameters.anodeThicknessStates.wet_uncompressed}
                  </button>
                  <button
                    type="button"
                    disabled={isL0}
                    data-compression-state="compressed"
                    className={operationalCompression === 'compressed' ? 'active' : ''}
                    aria-pressed={operationalCompression === 'compressed'}
                    onClick={() =>
                      applyGeometryPatch({ anodeThicknessState: 'compressed_in_cell' })
                    }
                  >
                    {t.parameters.anodeThicknessStates.compressed_in_cell}
                  </button>
                </div>
              </div>
            )}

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
