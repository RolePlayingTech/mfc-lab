import { useMemo, useRef, useState } from 'react';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import {
  type BatchMatrixCategory,
  type ControlledMatrixResult,
  getBatchMatrixCatalogOptions,
  SWEEP_2D_PRESETS,
  SWEEP_PARAMETER_LIST,
  SWEEP_PARAMETER_SPECS,
  type Sweep1DResult,
  type Sweep2DMetricId,
  type Sweep2DPresetId,
  type Sweep2DResult,
  type SweepDynamicHorizonDays,
  type SweepMode,
  type SweepParameterId,
} from '../../simulation/sweeps.ts';
import type { InoculumConditionId, SavedRun, SimulationConfig } from '../../simulation/types.ts';
import type { UncertaintyAnalysisResult } from '../../simulation/uncertainty.ts';
import { useComputeWorker } from '../../worker/useComputeWorker.ts';
import {
  exportProvenanceJson,
  exportPublicationSvg,
  formatControlledMatrixCsv,
  formatSweep1DCsv,
  formatSweep2DCsv,
  formatUncertaintyCsv,
  triggerFileDownload,
} from '../shared/exportUtils.ts';
import { RunsCompareTab } from './RunsCompareTab.tsx';
import {
  ControlledMatrixChart,
  type HeatmapPalette,
  type MatrixSortKey,
  SpearmanTornadoChart,
  Sweep1DChart,
  Sweep2DHeatmap,
  UncertaintyRibbonChart,
} from './SweepCharts.tsx';
import { SyncDualReactorCompare } from './SyncDualReactorCompare.tsx';
import { SWEEPS_I18N } from './sweepsI18n.ts';
import './sweeps.css';

export type SweepsSubTabId = 'ab-runs' | 'sweeps' | 'matrix' | 'uncertainty' | 'sync-dual';

export interface SweepsCompareTabProps {
  liveConfig: SimulationConfig;
  runs: SavedRun[];
  slotAId: string | null;
  slotBId: string | null;
  onSaveCurrent: () => void;
  onQuickPairCompare: () => void;
  onAssignA: (id: string) => void;
  onAssignB: (id: string) => void;
  onLoadRun: (run: SavedRun) => void;
  onDeleteRun: (id: string) => void;
  t: TranslationDictionary;
  locale: Locale;
}

const DEFAULT_MATRIX_SELECTIONS: Readonly<Record<BatchMatrixCategory, readonly string[]>> = {
  anode: ['carbon-cloth', 'graphite-brush', 'carbon-felt', 'graphite-plate', 'biochar'],
  cathode: ['pt-c', 'fe-n-c', 'mno2', 'activated-carbon', 'plain-carbon'],
  microbe: [
    'mixed-wastewater-consortium',
    'geobacter_sulfurreducens_pca',
    'shewanella_oneidensis_mr1',
    'rhodoferax_ferrireducens',
  ],
  substrate: ['acetate', 'lactate', 'glucose', 'wastewater'],
};

export function SweepsCompareTab({
  liveConfig,
  runs,
  slotAId,
  slotBId,
  onSaveCurrent,
  onQuickPairCompare,
  onAssignA,
  onAssignB,
  onLoadRun,
  onDeleteRun,
  t,
  locale,
}: SweepsCompareTabProps) {
  const dict = SWEEPS_I18N[locale];
  /** Localized display name for a matrix candidate (stable catalogue IDs, data unchanged). */
  const matrixItemName = (category: BatchMatrixCategory, id: string, fallback: string): string => {
    if (category === 'anode') return t.research.materialLabels.anodes[id]?.name ?? fallback;
    if (category === 'cathode') return t.research.materialLabels.cathodes[id]?.name ?? fallback;
    return fallback;
  };
  const compute = useComputeWorker();
  const [subTab, setSubTab] = useState<SweepsSubTabId>('ab-runs');

  // --- 1D Sweep State ---
  const [param1D, setParam1D] = useState<SweepParameterId>('electrodeSpacingM');
  const [min1DDisplay, setMin1DDisplay] = useState<number>(() =>
    SWEEP_PARAMETER_SPECS.electrodeSpacingM.toDisplay(SWEEP_PARAMETER_SPECS.electrodeSpacingM.defaultMin)
  );
  const [max1DDisplay, setMax1DDisplay] = useState<number>(() =>
    SWEEP_PARAMETER_SPECS.electrodeSpacingM.toDisplay(SWEEP_PARAMETER_SPECS.electrodeSpacingM.defaultMax)
  );
  const [steps1D, setSteps1D] = useState<number>(17);
  const [spacing1D, setSpacing1D] = useState<'linear' | 'log'>('linear');
  const [mode1D, setMode1D] = useState<SweepMode>('reference');
  const [horizon1D, setHorizon1D] = useState<SweepDynamicHorizonDays>(14);
  const [inoculum1D, setInoculum1D] = useState<InoculumConditionId>('fresh');
  const [includePeak1D, setIncludePeak1D] = useState<boolean>(true);
  const [sweep1DResult, setSweep1DResult] = useState<Sweep1DResult | null>(null);
  const svg1DRef = useRef<SVGSVGElement>(null);

  // --- 2D Heatmap State ---
  const [activePreset2D, setActivePreset2D] = useState<Sweep2DPresetId>('spacing_x_anode_thickness');
  const [xParam2D, setXParam2D] = useState<SweepParameterId>('electrodeSpacingM');
  const [yParam2D, setYParam2D] = useState<SweepParameterId>('anodeThicknessM');
  const [metric2D, setMetric2D] = useState<Sweep2DMetricId>('powerDensityMWPerM2');
  const [gridSize2D, setGridSize2D] = useState<number>(9);
  const [palette2D, setPalette2D] = useState<HeatmapPalette>('viridis');
  const [sweep2DResult, setSweep2DResult] = useState<Sweep2DResult | null>(null);
  const svg2DRef = useRef<SVGSVGElement>(null);

  // --- Controlled Batch Matrix State ---
  const [matrixCategory, setMatrixCategory] = useState<BatchMatrixCategory>('anode');
  const [selectedMatrixIds, setSelectedMatrixIds] = useState<string[]>([
    ...DEFAULT_MATRIX_SELECTIONS.anode,
  ]);
  const [matrixIncludeDynamic, setMatrixIncludeDynamic] = useState<boolean>(false);
  const [matrixHorizon, setMatrixHorizon] = useState<SweepDynamicHorizonDays>(30);
  const [matrixSortBy, setMatrixSortBy] = useState<MatrixSortKey>('fixedPower');
  const [matrixResult, setMatrixResult] = useState<ControlledMatrixResult | null>(null);
  const svgMatrixRef = useRef<SVGSVGElement>(null);

  // --- Sourced Uncertainty State ---
  const [uncSamples, setUncSamples] = useState<number>(64);
  const [uncSeed, setUncSeed] = useState<number>(42);
  const [uncIncludeRibbon, setUncIncludeRibbon] = useState<boolean>(true);
  const [uncResult, setUncResult] = useState<UncertaintyAnalysisResult | null>(null);
  const svgRibbonRef = useRef<SVGSVGElement>(null);
  const svgSpearmanRef = useRef<SVGSVGElement>(null);

  const handleParam1DChange = (nextId: SweepParameterId) => {
    const spec = SWEEP_PARAMETER_SPECS[nextId];
    setParam1D(nextId);
    setMin1DDisplay(Number(spec.toDisplay(spec.defaultMin).toPrecision(4)));
    setMax1DDisplay(Number(spec.toDisplay(spec.defaultMax).toPrecision(4)));
    setSpacing1D(spec.recommendedSpacing);
  };

  const handleRunSweep1D = () => {
    const spec = SWEEP_PARAMETER_SPECS[param1D];
    compute.runSweep1D(
      {
        baseConfig: liveConfig,
        parameterId: param1D,
        min: spec.fromDisplay(min1DDisplay),
        max: spec.fromDisplay(max1DDisplay),
        steps: Math.max(2, Math.min(41, steps1D)),
        spacing: spacing1D,
        mode: mode1D,
        dynamicHorizonDays: horizon1D,
        initialCondition: inoculum1D,
        computePolarization: includePeak1D,
      },
      (res) => setSweep1DResult(res)
    );
  };

  const handleApply2DPreset = (presetId: Sweep2DPresetId) => {
    const preset = SWEEP_2D_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setActivePreset2D(presetId);
    setXParam2D(preset.xParam);
    setYParam2D(preset.yParam);
    setMetric2D(preset.defaultMetric);
  };

  const handleRunSweep2D = () => {
    const preset = SWEEP_2D_PRESETS.find((p) => p.id === activePreset2D);
    const xSpec = SWEEP_PARAMETER_SPECS[xParam2D];
    const ySpec = SWEEP_PARAMETER_SPECS[yParam2D];
    const usePresetBounds = preset && preset.xParam === xParam2D && preset.yParam === yParam2D;
    const n = Math.max(2, Math.min(15, gridSize2D));
    compute.runSweep2D(
      {
        baseConfig: liveConfig,
        xParam: xParam2D,
        xMin: usePresetBounds ? preset.xMin : xSpec.defaultMin,
        xMax: usePresetBounds ? preset.xMax : xSpec.defaultMax,
        xSteps: n,
        xSpacing: usePresetBounds ? preset.xSpacing : xSpec.recommendedSpacing,
        yParam: yParam2D,
        yMin: usePresetBounds ? preset.yMin : ySpec.defaultMin,
        yMax: usePresetBounds ? preset.yMax : ySpec.defaultMax,
        ySteps: n,
        ySpacing: usePresetBounds ? preset.ySpacing : ySpec.recommendedSpacing,
        metric: metric2D,
      },
      (res) => setSweep2DResult(res)
    );
  };

  const matrixCatalogOptions = useMemo(
    () => getBatchMatrixCatalogOptions(matrixCategory),
    [matrixCategory]
  );

  const handleMatrixCategoryChange = (cat: BatchMatrixCategory) => {
    setMatrixCategory(cat);
    setSelectedMatrixIds([...DEFAULT_MATRIX_SELECTIONS[cat]]);
  };

  const toggleMatrixCandidate = (id: string) => {
    setSelectedMatrixIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((item) => item !== id);
      }
      if (prev.length >= 8) return prev;
      return [...prev, id];
    });
  };

  const handleRunMatrix = () => {
    if (selectedMatrixIds.length < 2) return;
    compute.runControlledBatchMatrix(
      {
        baseConfig: liveConfig,
        category: matrixCategory,
        itemIds: selectedMatrixIds,
        includeDynamic: matrixIncludeDynamic,
        dynamicHorizonDays: matrixHorizon,
      },
      (res) => setMatrixResult(res)
    );
  };

  const sortedMatrixRows = useMemo(() => {
    if (!matrixResult) return [];
    const copy = [...matrixResult.rows];
    copy.sort((a, b) => {
      switch (matrixSortBy) {
        case 'peakPower':
          return b.peakPowerMWPerM2 - a.peakPowerMWPerM2;
        case 'ce':
          return b.cePercent - a.cePercent;
        case 'ohmic':
          return a.ohmicResistanceOhm - b.ohmicResistanceOhm;
        case 'energy':
          return (b.dynamicEnergyMWh ?? 0) - (a.dynamicEnergyMWh ?? 0);
        case 'fixedPower':
        default:
          return b.fixedLoadPowerMWPerM2 - a.fixedLoadPowerMWPerM2;
      }
    });
    return copy;
  }, [matrixResult, matrixSortBy]);

  const handleRunUncertainty = () => {
    compute.runUncertainty(
      {
        baseConfig: liveConfig,
        sampleCount: Math.max(32, Math.min(160, uncSamples)),
        seed: uncSeed,
        includePolarizationRibbon: uncIncludeRibbon,
      },
      (res) => setUncResult(res)
    );
  };

  const spec1D = SWEEP_PARAMETER_SPECS[param1D];
  const progressPct = compute.progress
    ? Math.min(100, Math.round((compute.progress.completed / Math.max(1, compute.progress.total)) * 100))
    : 0;

  return (
    <div className="panel-stack" data-testid="sweeps-compare-workbench">
      {/* Sub-tabs inside Runs & A/B (defaulting to A/B Runs to preserve 100% E2E behavior) */}
      <div className="sweeps-subtabs" role="tablist" aria-label="Research comparison tools">
        {(
          [
            ['ab-runs', dict.subTabs.abRuns],
            ['sweeps', dict.subTabs.sweeps],
            ['matrix', dict.subTabs.matrix],
            ['uncertainty', dict.subTabs.uncertainty],
            ['sync-dual', dict.subTabs.syncDual],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            data-testid={`sweeps-subtab-${id}`}
            aria-selected={subTab === id}
            className={subTab === id ? 'active' : ''}
            onClick={() => setSubTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Live Compute Worker progress bar (shown whenever background compute job is active) */}
      {compute.busy && compute.progress && (
        <div className="sweeps-progress-box" role="status" data-testid="compute-worker-progress">
          <div className="row-between">
            <span>
              {dict.common.progressLabel}: <strong>{compute.progress.completed}</strong> /{' '}
              {compute.progress.total} ({progressPct}%)
            </span>
            <button type="button" className="btn-small" onClick={() => compute.cancelJob()}>
              {dict.common.cancel}
            </button>
          </div>
          <div className="sweeps-progress-bar">
            <div className="sweeps-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
        </div>
      )}

      {compute.error && (
        <div className="inline-warn" role="alert">
          {compute.error}
        </div>
      )}

      {/* Sub-tab 1: Classic Saved Runs & A/B Compare (100% intact) */}
      {subTab === 'ab-runs' && (
        <RunsCompareTab
          runs={runs}
          slotAId={slotAId}
          slotBId={slotBId}
          onSaveCurrent={onSaveCurrent}
          onQuickPairCompare={onQuickPairCompare}
          onAssignA={onAssignA}
          onAssignB={onAssignB}
          onLoadRun={onLoadRun}
          onDeleteRun={onDeleteRun}
          t={t}
        />
      )}

      {/* Sub-tab 2: 1D Parametric Sweeps & 2D Interaction Heatmaps */}
      {subTab === 'sweeps' && (
        <>
          <section className="card" data-testid="sweep-1d-section">
            <div className="row-between">
              <h3>{dict.sweep1d.title}</h3>
              <span className="pill">{liveConfig.fidelity}</span>
            </div>
            <p className="catalog-note">{dict.sweep1d.subtitle}</p>

            <div className="sweeps-form-grid">
              <label className="sweeps-field">
                <span>{dict.sweep1d.parameterLabel}</span>
                <select
                  value={param1D}
                  onChange={(e) => handleParam1DChange(e.target.value as SweepParameterId)}
                  data-testid="sweep-1d-param-select"
                >
                  {SWEEP_PARAMETER_LIST.map((sp) => (
                    <option key={sp.id} value={sp.id}>
                      {dict.params[sp.id]} ({sp.displayUnit})
                    </option>
                  ))}
                </select>
              </label>

              <label className="sweeps-field">
                <span>Mode</span>
                <select value={mode1D} onChange={(e) => setMode1D(e.target.value as SweepMode)}>
                  <option value="reference">{dict.common.referenceMode}</option>
                  <option value="dynamic">{dict.common.dynamicMode}</option>
                </select>
              </label>
            </div>

            <div className="sweeps-form-grid-3">
              <label className="sweeps-field">
                <span>
                  {dict.sweep1d.minLabel} ({spec1D.displayUnit})
                </span>
                <input
                  type="number"
                  step="any"
                  value={min1DDisplay}
                  onChange={(e) => setMin1DDisplay(Number(e.target.value))}
                />
              </label>
              <label className="sweeps-field">
                <span>
                  {dict.sweep1d.maxLabel} ({spec1D.displayUnit})
                </span>
                <input
                  type="number"
                  step="any"
                  value={max1DDisplay}
                  onChange={(e) => setMax1DDisplay(Number(e.target.value))}
                />
              </label>
              <label className="sweeps-field">
                <span>{dict.sweep1d.stepsLabel}</span>
                <input
                  type="number"
                  min={2}
                  max={41}
                  value={steps1D}
                  onChange={(e) => setSteps1D(Math.max(2, Math.min(41, Number(e.target.value) || 2)))}
                />
              </label>
            </div>

            <div className="sweeps-form-grid">
              <label className="sweeps-field">
                <span>{dict.sweep1d.spacingLabel}</span>
                <select value={spacing1D} onChange={(e) => setSpacing1D(e.target.value as 'linear' | 'log')}>
                  <option value="linear">{dict.common.linearSpacing}</option>
                  <option value="log">{dict.common.logSpacing}</option>
                </select>
              </label>
              {mode1D === 'dynamic' && (
                <label className="sweeps-field">
                  <span>{dict.common.horizonDays} / {dict.common.inoculum}</span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <select
                      value={horizon1D}
                      onChange={(e) => setHorizon1D(Number(e.target.value) as SweepDynamicHorizonDays)}
                    >
                      <option value={7}>7 d</option>
                      <option value={14}>14 d</option>
                      <option value={30}>30 d</option>
                    </select>
                    <select
                      value={inoculum1D}
                      onChange={(e) => setInoculum1D(e.target.value as InoculumConditionId)}
                    >
                      <option value="fresh">{t.experiment.inoculum.fresh}</option>
                      <option value="partial">{t.experiment.inoculum.partial}</option>
                      <option value="mature">{t.experiment.inoculum.mature}</option>
                    </select>
                  </div>
                </label>
              )}
            </div>

            <label className="sweeps-checkbox">
              <input
                type="checkbox"
                checked={includePeak1D}
                onChange={(e) => setIncludePeak1D(e.target.checked)}
              />
              <span>{dict.sweep1d.includePeakLabel}</span>
            </label>

            <div className="sweeps-action-bar">
              <button
                type="button"
                className="btn-primary"
                disabled={compute.busy}
                onClick={handleRunSweep1D}
                data-testid="run-sweep-1d-btn"
              >
                {compute.busy ? dict.common.running : dict.common.run}
              </button>
            </div>

            {sweep1DResult && (
              <>
                <Sweep1DChart result={sweep1DResult} dict={dict} svgRef={svg1DRef} />
                <div className="sweeps-export-strip">
                  <span className="muted" style={{ fontSize: '0.7rem' }}>
                    {dict.common.elapsedPrefix} {sweep1DResult.elapsedMs} ms
                  </span>
                  <div className="sweeps-export-btns">
                    <button
                      type="button"
                      className="btn-small"
                      onClick={() =>
                        exportPublicationSvg(
                          svg1DRef.current,
                          `mfc-lab-sweep1d-${sweep1DResult.parameterId}.svg`,
                          {
                            title: `${dict.sweep1d.title}: ${dict.params[sweep1DResult.parameterId]}`,
                            subtitle: `${sweep1DResult.topology} · ${sweep1DResult.fidelity} · ${sweep1DResult.mode} (${sweep1DResult.points.length} pts)`,
                            provenanceFooter: `MFC Lab · Normalized to projected anode area A_a · ${new Date().toISOString().slice(0, 10)}`,
                          }
                        )
                      }
                    >
                      {dict.common.exportSvg}
                    </button>
                    <button
                      type="button"
                      className="btn-small"
                      onClick={() =>
                        triggerFileDownload(
                          `mfc-lab-sweep1d-${sweep1DResult.parameterId}.csv`,
                          formatSweep1DCsv(sweep1DResult),
                          'text/csv'
                        )
                      }
                    >
                      {dict.common.exportCsv}
                    </button>
                    <button
                      type="button"
                      className="btn-small"
                      onClick={() =>
                        exportProvenanceJson(
                          `mfc-lab-sweep1d-${sweep1DResult.parameterId}.json`,
                          sweep1DResult
                        )
                      }
                    >
                      {dict.common.exportJson}
                    </button>
                  </div>
                </div>
              </>
            )}
          </section>

          <section className="card" data-testid="sweep-2d-section">
            <h3>{dict.sweep2d.title}</h3>
            <p className="catalog-note">{dict.sweep2d.subtitle}</p>

            <div className="sweeps-preset-chips" role="group" aria-label={dict.sweep2d.presetsLabel}>
              {SWEEP_2D_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`sweeps-preset-chip ${activePreset2D === preset.id ? 'active' : ''}`}
                  onClick={() => handleApply2DPreset(preset.id)}
                >
                  {dict.presets2D[preset.id]}
                </button>
              ))}
            </div>

            {activePreset2D === 'spacing_x_anode_thickness' && liveConfig.fidelity !== 'L2' && (
              <div className="inline-info" style={{ marginTop: 6 }}>
                {dict.sweep2d.l2RecommendedNote}
              </div>
            )}

            <div className="sweeps-form-grid">
              <label className="sweeps-field">
                <span>{dict.sweep2d.xAxisLabel}</span>
                <select value={xParam2D} onChange={(e) => setXParam2D(e.target.value as SweepParameterId)}>
                  {SWEEP_PARAMETER_LIST.map((sp) => (
                    <option key={sp.id} value={sp.id}>
                      {dict.params[sp.id]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="sweeps-field">
                <span>{dict.sweep2d.yAxisLabel}</span>
                <select value={yParam2D} onChange={(e) => setYParam2D(e.target.value as SweepParameterId)}>
                  {SWEEP_PARAMETER_LIST.map((sp) => (
                    <option key={sp.id} value={sp.id}>
                      {dict.params[sp.id]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="sweeps-form-grid-3">
              <label className="sweeps-field">
                <span>{dict.sweep2d.metricLabel}</span>
                <select value={metric2D} onChange={(e) => setMetric2D(e.target.value as Sweep2DMetricId)}>
                  {(
                    [
                      'powerDensityMWPerM2',
                      'peakPowerMWPerM2',
                      'voltageV',
                      'cePercent',
                      'ohmicLossMv',
                    ] as const
                  ).map((m) => (
                    <option key={m} value={m}>
                      {dict.metrics2D[m]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="sweeps-field">
                <span>{dict.sweep2d.gridSizeLabel}</span>
                <input
                  type="number"
                  min={2}
                  max={15}
                  value={gridSize2D}
                  onChange={(e) => setGridSize2D(Math.max(2, Math.min(15, Number(e.target.value) || 5)))}
                />
              </label>
              <label className="sweeps-field">
                <span>{dict.sweep2d.colormapLabel}</span>
                <select value={palette2D} onChange={(e) => setPalette2D(e.target.value as HeatmapPalette)}>
                  <option value="viridis">Viridis</option>
                  <option value="magma">Magma</option>
                </select>
              </label>
            </div>

            <div className="sweeps-action-bar">
              <button
                type="button"
                className="btn-primary"
                disabled={compute.busy}
                onClick={handleRunSweep2D}
                data-testid="run-sweep-2d-btn"
              >
                {compute.busy ? dict.common.running : dict.common.run}
              </button>
            </div>

            {sweep2DResult && (
              <>
                <Sweep2DHeatmap result={sweep2DResult} palette={palette2D} dict={dict} svgRef={svg2DRef} />
                <div className="sweeps-export-strip">
                  <span className="muted" style={{ fontSize: '0.7rem' }}>
                    {sweep2DResult.xValues.length}×{sweep2DResult.yValues.length} · {dict.common.elapsedPrefix}{' '}
                    {sweep2DResult.elapsedMs} ms
                  </span>
                  <div className="sweeps-export-btns">
                    <button
                      type="button"
                      className="btn-small"
                      onClick={() =>
                        exportPublicationSvg(
                          svg2DRef.current,
                          `mfc-lab-heatmap-${sweep2DResult.xParam}-x-${sweep2DResult.yParam}.svg`,
                          {
                            title: `${dict.params[sweep2DResult.xParam]} × ${dict.params[sweep2DResult.yParam]}`,
                            subtitle: `${dict.metrics2D[sweep2DResult.metric]} · ${sweep2DResult.topology} (${sweep2DResult.fidelity})`,
                            provenanceFooter: `MFC Lab 2D Sweep · Palette: ${palette2D}`,
                          }
                        )
                      }
                    >
                      {dict.common.exportSvg}
                    </button>
                    <button
                      type="button"
                      className="btn-small"
                      onClick={() =>
                        triggerFileDownload(
                          `mfc-lab-heatmap-${sweep2DResult.xParam}-x-${sweep2DResult.yParam}.csv`,
                          formatSweep2DCsv(sweep2DResult),
                          'text/csv'
                        )
                      }
                    >
                      {dict.common.exportCsv}
                    </button>
                    <button
                      type="button"
                      className="btn-small"
                      onClick={() =>
                        exportProvenanceJson(
                          `mfc-lab-heatmap-${sweep2DResult.xParam}-x-${sweep2DResult.yParam}.json`,
                          sweep2DResult
                        )
                      }
                    >
                      {dict.common.exportJson}
                    </button>
                  </div>
                </div>
              </>
            )}
          </section>
        </>
      )}

      {/* Sub-tab 3: Controlled Batch Material / Catalyst / Microbe / Substrate Matrix */}
      {subTab === 'matrix' && (
        <section className="card" data-testid="controlled-matrix-section">
          <div className="row-between">
            <h3>{dict.matrix.title}</h3>
            <span className="pill">{dict.matrix.zeroHiddenDiffBadge}</span>
          </div>
          <p className="catalog-note">{dict.matrix.subtitle}</p>

          <div className="sweeps-form-grid">
            <label className="sweeps-field">
              <span>{dict.matrix.categoryLabel}</span>
              <select
                value={matrixCategory}
                onChange={(e) => handleMatrixCategoryChange(e.target.value as BatchMatrixCategory)}
                data-testid="matrix-category-select"
              >
                {(['anode', 'cathode', 'microbe', 'substrate'] as const).map((cat) => (
                  <option key={cat} value={cat}>
                    {dict.matrix.categories[cat]}
                  </option>
                ))}
              </select>
            </label>

            <label className="sweeps-field">
              <span>{dict.matrix.sortByLabel}</span>
              <select value={matrixSortBy} onChange={(e) => setMatrixSortBy(e.target.value as MatrixSortKey)}>
                <option value="fixedPower">{dict.matrix.sortFixedPower}</option>
                <option value="peakPower">{dict.matrix.sortPeakPower}</option>
                <option value="ce">{dict.matrix.sortCe}</option>
                <option value="ohmic">{dict.matrix.sortOhmic}</option>
                {matrixIncludeDynamic && <option value="energy">{dict.matrix.sortEnergy}</option>}
              </select>
            </label>
          </div>

          <div style={{ marginTop: 8 }}>
            <div className="row-between" style={{ fontSize: '0.73rem' }}>
              <strong>
                {dict.matrix.candidatesLabel} ({selectedMatrixIds.length}/8)
              </strong>
              <span className="muted">{dict.matrix.selectRangeHint}</span>
            </div>
            <div className="sweeps-candidate-grid">
              {matrixCatalogOptions.map((opt) => {
                const checked = selectedMatrixIds.includes(opt.id);
                return (
                  <label key={opt.id} className="sweeps-candidate-item">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!checked && selectedMatrixIds.length >= 8}
                      onChange={() => toggleMatrixCandidate(opt.id)}
                    />
                    <span>{matrixItemName(matrixCategory, opt.id, opt.name)}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="sweeps-action-bar" style={{ justifyContent: 'space-between' }}>
            <label className="sweeps-checkbox" style={{ marginTop: 0 }}>
              <input
                type="checkbox"
                checked={matrixIncludeDynamic}
                onChange={(e) => setMatrixIncludeDynamic(e.target.checked)}
              />
              <span>{dict.matrix.includeDynamicLabel}</span>
            </label>
            {matrixIncludeDynamic && (
              <select
                value={matrixHorizon}
                onChange={(e) => setMatrixHorizon(Number(e.target.value) as SweepDynamicHorizonDays)}
                style={{ fontSize: '0.75rem', padding: '3px 6px' }}
              >
                <option value={7}>7 d</option>
                <option value={14}>14 d</option>
                <option value={30}>30 d</option>
              </select>
            )}
          </div>

          <div className="sweeps-action-bar">
            <button
              type="button"
              className="btn-primary"
              disabled={compute.busy || selectedMatrixIds.length < 2}
              onClick={handleRunMatrix}
              data-testid="run-matrix-btn"
            >
              {compute.busy ? dict.common.running : dict.common.run}
            </button>
          </div>

          {matrixResult && (
            <>
              <div className="inline-info" style={{ marginTop: 8 }}>
                <strong>{dict.matrix.heldConstantTitle}:</strong> {matrixResult.controlledConditionsNotice}
              </div>

              <ControlledMatrixChart rows={sortedMatrixRows} sortBy={matrixSortBy} svgRef={svgMatrixRef} />

              <div className="sweeps-table-scroll">
                <table className="sweeps-data-table" data-testid="controlled-matrix-table">
                  <thead>
                    <tr>
                      <th>{dict.matrix.candidateCol}</th>
                      <th>{dict.matrix.fixedPowerCol}</th>
                      <th>{dict.matrix.peakPowerCol}</th>
                      <th>{dict.matrix.rOptCol}</th>
                      <th>{dict.matrix.voltageCol}</th>
                      <th>{dict.matrix.ceCol}</th>
                      <th>{dict.matrix.ohmicCol}</th>
                      <th>{dict.matrix.limitCol}</th>
                      {matrixResult.includeDynamic && (
                        <>
                          <th>{dict.matrix.energyCol}</th>
                          <th>{dict.matrix.codRemovalCol}</th>
                          <th>{dict.matrix.stabCol}</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {sortedMatrixRows.map((row) => (
                      <tr key={row.id}>
                        <td title={row.baselineDisclosure}>
                          <strong>{matrixItemName(matrixResult.category, row.id, row.name)}</strong>
                        </td>
                        <td>{row.fixedLoadPowerMWPerM2.toFixed(1)}</td>
                        <td>{row.peakPowerMWPerM2.toFixed(1)}</td>
                        <td>{row.optimalResistanceOhm !== null ? `${row.optimalResistanceOhm.toFixed(0)} Ω` : '—'}</td>
                        <td>{(row.voltageV * 1000).toFixed(0)}</td>
                        <td>{row.cePercent.toFixed(1)}%</td>
                        <td>{row.ohmicResistanceOhm.toFixed(1)} Ω</td>
                        <td>{dict.limitingRegimes[row.limitingMechanism]}</td>
                        {matrixResult.includeDynamic && (
                          <>
                            <td>{row.dynamicEnergyMWh !== null ? row.dynamicEnergyMWh.toFixed(2) : '—'}</td>
                            <td>
                              {row.dynamicCodRemovalPct !== null ? `${row.dynamicCodRemovalPct.toFixed(1)}%` : '—'}
                            </td>
                            <td>
                              {row.stabilizationTimeDays !== null
                                ? `${row.stabilizationTimeDays.toFixed(1)} d`
                                : (row.stabilizationStatus ?? '—')}
                            </td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="sweeps-export-strip">
                <span className="muted" style={{ fontSize: '0.7rem' }}>
                  {matrixResult.rows.length} candidates · {dict.common.elapsedPrefix} {matrixResult.elapsedMs} ms
                </span>
                <div className="sweeps-export-btns">
                  <button
                    type="button"
                    className="btn-small"
                    onClick={() =>
                      exportPublicationSvg(
                        svgMatrixRef.current,
                        `mfc-lab-matrix-${matrixResult.category}.svg`,
                        {
                          title: `${dict.matrix.title}: ${dict.matrix.categories[matrixResult.category]}`,
                          subtitle: `${matrixResult.heldConstant.topology} · ${matrixResult.heldConstant.fidelity} · R_ext=${matrixResult.heldConstant.externalResistanceOhm} Ω`,
                          provenanceFooter: matrixResult.controlledConditionsNotice,
                        }
                      )
                    }
                  >
                    {dict.common.exportSvg}
                  </button>
                  <button
                    type="button"
                    className="btn-small"
                    onClick={() =>
                      triggerFileDownload(
                        `mfc-lab-matrix-${matrixResult.category}.csv`,
                        formatControlledMatrixCsv(matrixResult),
                        'text/csv'
                      )
                    }
                  >
                    {dict.common.exportCsv}
                  </button>
                  <button
                    type="button"
                    className="btn-small"
                    onClick={() =>
                      exportProvenanceJson(`mfc-lab-matrix-${matrixResult.category}.json`, matrixResult)
                    }
                  >
                    {dict.common.exportJson}
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {/* Sub-tab 4: Sourced-Range Uncertainty & Spearman Sensitivity */}
      {subTab === 'uncertainty' && (
        <section className="card" data-testid="uncertainty-section">
          <div className="row-between">
            <h3>{dict.uncertainty.title}</h3>
            <span className="pill">LHS · {liveConfig.fidelity}</span>
          </div>
          <p className="catalog-note">{dict.uncertainty.subtitle}</p>

          {liveConfig.fidelity === 'L0' ? (
            <div className="inline-warn">{dict.uncertainty.l0UnavailableNote}</div>
          ) : (
            <>
              <div className="sweeps-form-grid">
                <label className="sweeps-field">
                  <span>{dict.uncertainty.samplesLabel}</span>
                  <input
                    type="number"
                    min={32}
                    max={160}
                    step={8}
                    value={uncSamples}
                    onChange={(e) => setUncSamples(Math.max(32, Math.min(160, Number(e.target.value) || 64)))}
                  />
                </label>
                <label className="sweeps-field">
                  <span>{dict.uncertainty.seedLabel}</span>
                  <input
                    type="number"
                    value={uncSeed}
                    onChange={(e) => setUncSeed(Math.round(Number(e.target.value) || 42))}
                  />
                </label>
              </div>

              <label className="sweeps-checkbox">
                <input
                  type="checkbox"
                  checked={uncIncludeRibbon}
                  onChange={(e) => setUncIncludeRibbon(e.target.checked)}
                />
                <span>{dict.uncertainty.includeRibbonLabel}</span>
              </label>

              <div className="sweeps-action-bar">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={compute.busy}
                  onClick={handleRunUncertainty}
                  data-testid="run-uncertainty-btn"
                >
                  {compute.busy ? dict.common.running : dict.common.run}
                </button>
              </div>

              {uncResult && (
                <>
                  {/* Mandatory Honest Scientific Disclosure */}
                  <div className="sweeps-disclosure-banner" role="note" data-testid="uncertainty-disclosure">
                    <strong>{locale === 'pl' ? uncResult.disclosurePl : uncResult.disclosureEn}</strong>
                  </div>

                  {!uncResult.ok ? (
                    <div className="inline-warn" style={{ marginTop: 8 }}>
                      {dict.uncertainty.noRangesNote}
                    </div>
                  ) : (
                    <>
                      {/* KPI p10 / p50 / p90 Cards */}
                      <div className="sweeps-kpi-grid" data-testid="uncertainty-kpi-grid">
                        <div className="sweeps-kpi-card">
                          <span>{dict.uncertainty.kpiPowerLabel}</span>
                          <strong>{uncResult.kpis.powerDensityMWPerM2.p50.toFixed(1)} mW/m²</strong>
                          <small>
                            p10–p90: {uncResult.kpis.powerDensityMWPerM2.p10.toFixed(1)} –{' '}
                            {uncResult.kpis.powerDensityMWPerM2.p90.toFixed(1)} (base{' '}
                            {uncResult.kpis.powerDensityMWPerM2.baseline.toFixed(1)})
                          </small>
                        </div>
                        <div className="sweeps-kpi-card">
                          <span>{dict.uncertainty.kpiVoltageLabel}</span>
                          <strong>{uncResult.kpis.voltageMv.p50.toFixed(0)} mV</strong>
                          <small>
                            p10–p90: {uncResult.kpis.voltageMv.p10.toFixed(0)} –{' '}
                            {uncResult.kpis.voltageMv.p90.toFixed(0)} mV
                          </small>
                        </div>
                        <div className="sweeps-kpi-card">
                          <span>{dict.uncertainty.kpiCeLabel}</span>
                          <strong>{uncResult.kpis.cePercent.p50.toFixed(1)}%</strong>
                          <small>
                            p10–p90: {uncResult.kpis.cePercent.p10.toFixed(1)}% –{' '}
                            {uncResult.kpis.cePercent.p90.toFixed(1)}%
                          </small>
                        </div>
                        <div className="sweeps-kpi-card">
                          <span>{dict.uncertainty.kpiOhmicLabel}</span>
                          <strong>{uncResult.kpis.ohmicResistanceOhm.p50.toFixed(1)} Ω</strong>
                          <small>
                            p10–p90: {uncResult.kpis.ohmicResistanceOhm.p10.toFixed(1)} –{' '}
                            {uncResult.kpis.ohmicResistanceOhm.p90.toFixed(1)} Ω
                          </small>
                        </div>
                      </div>

                      {/* Polarization Ribbon */}
                      {uncResult.polarizationRibbon.length >= 2 && (
                        <>
                          <h4 style={{ marginTop: 10, marginBottom: 2, fontSize: '0.8rem' }}>
                            {dict.uncertainty.ribbonTitle}
                          </h4>
                          <UncertaintyRibbonChart
                            ribbon={uncResult.polarizationRibbon}
                            dict={dict}
                            svgRef={svgRibbonRef}
                          />
                        </>
                      )}

                      {/* Spearman Rank Tornado */}
                      {uncResult.spearmanSensitivity.length > 0 && (
                        <>
                          <h4 style={{ marginTop: 10, marginBottom: 2, fontSize: '0.8rem' }}>
                            {dict.uncertainty.spearmanTitle}
                          </h4>
                          <p className="catalog-note" style={{ marginTop: 0 }}>
                            {dict.uncertainty.spearmanSubtitle}
                          </p>
                          <SpearmanTornadoChart
                            entries={uncResult.spearmanSensitivity}
                            svgRef={svgSpearmanRef}
                          />
                        </>
                      )}

                      {/* Export buttons */}
                      <div className="sweeps-export-strip">
                        <span className="muted" style={{ fontSize: '0.7rem' }}>
                          N={uncResult.completedSamples} · seed={uncResult.seed} · {uncResult.elapsedMs} ms
                        </span>
                        <div className="sweeps-export-btns">
                          {uncResult.polarizationRibbon.length >= 2 && (
                            <button
                              type="button"
                              className="btn-small"
                              onClick={() =>
                                exportPublicationSvg(svgRibbonRef.current, 'mfc-lab-uncertainty-ribbon.svg', {
                                  title: dict.uncertainty.ribbonTitle,
                                  subtitle: `LHS N=${uncResult.completedSamples}, seed=${uncResult.seed} · ${uncResult.topology} (${uncResult.fidelity})`,
                                  provenanceFooter: uncResult.disclosureEn,
                                })
                              }
                            >
                              {dict.common.exportSvg}
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-small"
                            onClick={() =>
                              triggerFileDownload(
                                'mfc-lab-uncertainty-sensitivity.csv',
                                formatUncertaintyCsv(uncResult),
                                'text/csv'
                              )
                            }
                          >
                            {dict.common.exportCsv}
                          </button>
                          <button
                            type="button"
                            className="btn-small"
                            onClick={() =>
                              exportProvenanceJson('mfc-lab-uncertainty-provenance.json', uncResult)
                            }
                          >
                            {dict.common.exportJson}
                          </button>
                        </div>
                      </div>

                      {/* Provenance Audit Drawers */}
                      <details className="provenance-drawer" style={{ marginTop: 8 }}>
                        <summary className="provenance-summary">
                          <span className="provenance-summary-title">
                            {dict.uncertainty.sampledAuditTitle} ({uncResult.sampledParameters.length})
                          </span>
                        </summary>
                        <ul className="sweeps-audit-list">
                          {uncResult.sampledParameters.map((p) => (
                            <li key={p.id} className="sweeps-audit-item">
                              <div className="sweeps-audit-head">
                                <span>{p.label}</span>
                                <span>
                                  [{p.range[0].toPrecision(3)} – {p.range[1].toPrecision(3)}] {p.unit}
                                </span>
                              </div>
                              <div className="sweeps-audit-meta">
                                {p.status} · {p.source}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </details>

                      <details className="provenance-drawer" style={{ marginTop: 6 }}>
                        <summary className="provenance-summary">
                          <span className="provenance-summary-title">
                            {dict.uncertainty.excludedAuditTitle} ({uncResult.excludedParameters.length})
                          </span>
                        </summary>
                        <ul className="sweeps-audit-list">
                          {uncResult.excludedParameters.map((p) => (
                            <li key={p.id} className="sweeps-audit-item">
                              <div className="sweeps-audit-head">
                                <span>{p.label}</span>
                                <span className={`prov-status-badge prov-status-${p.status}`}>{p.status}</span>
                              </div>
                              <div className="sweeps-audit-meta">
                                {dict.uncertainty.exclusionReasons[p.reason]} · {p.source}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </details>
                    </>
                  )}
                </>
              )}
            </>
          )}
        </section>
      )}

      {/* Sub-tab 5: Synchronized Dual Reactor Compare */}
      {subTab === 'sync-dual' && (
        <SyncDualReactorCompare
          liveConfig={liveConfig}
          runs={runs}
          compute={compute}
          t={t}
          locale={locale}
        />
      )}
    </div>
  );
}
