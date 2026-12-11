import { useRef, useState } from 'react';
import { CORPUS_RANGES } from '../../data/catalogs/corpusRanges.ts';
import {
  ANODE_MATERIALS,
  CATHODE_MATERIALS,
  getAnodeMaterial,
  getCathodeMaterial,
  getMembraneMaterial,
  getSurfaceTreatment,
  MEMBRANE_MATERIALS,
  SURFACE_TREATMENTS,
} from '../../data/catalogs/materials.ts';
import { getMicrobe, MICROBE_CATALOG } from '../../data/catalogs/microbes.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import { runPhysicsSanityChecks } from '../../simulation/analytics.ts';
import { UnitConversions } from '../../simulation/constants.ts';
import { validateConfig } from '../../simulation/engine.ts';
import type { ModelFidelity, SavedRun, SimulationConfig } from '../../simulation/types.ts';
import type { SimulationController } from '../../worker/useSimulationWorker.ts';
import {
  CorpusRangeHint,
  LossBreakdownChart,
  PolarizationChart,
  SensitivityTornadoChart,
  TimeSeriesChart,
} from './MiniCharts.tsx';
import { RunsCompareTab } from './RunsCompareTab.tsx';

export type ResearchTabId = 'parameters' | 'analyze' | 'runs';

interface ResearchPanelProps {
  sim: SimulationController;
  t: TranslationDictionary;
  locale: Locale;
  activeTab: ResearchTabId;
  onTabChange: (tab: ResearchTabId) => void;
  runs: SavedRun[];
  slotAId: string | null;
  slotBId: string | null;
  onSaveCurrentRun: () => void;
  onQuickPairCompare: () => void;
  onAssignA: (id: string) => void;
  onAssignB: (id: string) => void;
  onLoadRun: (run: SavedRun) => void;
  onDeleteRun: (id: string) => void;
}

function downloadBlob(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ResearchPanel({
  sim,
  t,
  locale,
  activeTab,
  onTabChange,
  runs,
  slotAId,
  slotBId,
  onSaveCurrentRun,
  onQuickPairCompare,
  onAssignA,
  onAssignB,
  onLoadRun,
  onDeleteRun,
}: ResearchPanelProps) {
  const { config, snapshot, history, polarization, sensitivity } = sim;
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const tempC = UnitConversions.kelvinToCelsius(config.temperatureK);
  const codMgL = UnitConversions.kgPerM3ToMgPerL(config.initialCodKgPerM3);
  const areaCm2 = config.electrodeAreaM2 * 10000;
  const spacingCm = config.electrodeSpacingM * 100;
  const volumeMl = config.anodeVolumeM3 * 1e6;

  const anodeMat = getAnodeMaterial(config.anodeMaterialId);
  const cathodeMat = getCathodeMaterial(config.cathodeMaterialId);
  const treatment = getSurfaceTreatment(config.surfaceTreatmentId);
  const membrane = getMembraneMaterial(config.membraneMaterialId);
  const microbe = getMicrobe(config.microbeId);
  const physicsChecks = runPhysicsSanityChecks(snapshot, config);

  const handleFidelityChange = (fidelity: ModelFidelity) => {
    sim.reset({ ...config, fidelity });
  };

  const handleExportJson = () => {
    const manifest = {
      schemaVersion: config.schemaVersion,
      exportedAt: new Date().toISOString(),
      config,
      latestSnapshot: snapshot,
      polarization,
      historyPoints: history.length,
    };
    downloadBlob(
      `mfc-lab-${config.topology}-manifest.json`,
      JSON.stringify(manifest, null, 2),
      'application/json'
    );
  };

  const handleExportCsv = () => {
    const header =
      'time_s,voltage_V,current_A,power_W,power_density_W_m2,cod_kg_m3,biomass_kg_m3,coulombic_efficiency\n';
    const rows = history
      .map(
        (h) =>
          `${h.timeS.toFixed(1)},${h.voltageV.toExponential(5)},${h.currentA.toExponential(5)},${h.powerW.toExponential(5)},${h.powerDensityWpm2.toExponential(5)},${h.codKgPerM3.toExponential(5)},${h.biomassKgPerM3.toExponential(5)},${h.coulombicEfficiency.toFixed(5)}`
      )
      .join('\n');
    downloadBlob(`mfc-lab-${config.topology}-timeseries.csv`, header + rows, 'text/csv');
  };

  const handleImportManifest = async (file: File | undefined) => {
    if (!file) return;
    setImportError(null);
    try {
      const parsed = JSON.parse(await file.text()) as { config?: Partial<SimulationConfig> };
      const candidate: SimulationConfig = {
        ...config,
        ...(parsed.config ?? {}),
        geometry: {
          ...config.geometry,
          ...(parsed.config?.geometry ?? {}),
        },
      };
      const check = validateConfig(candidate);
      if (!check.valid) {
        setImportError(`${t.warnings.invalidManifest} (${check.errors.join('; ')})`);
        return;
      }
      sim.reset(candidate);
    } catch {
      setImportError(t.warnings.invalidManifest);
    }
  };

  return (
    <div className="panel-stack">
      {/* Workbench sub-tabs */}
      <div className="workbench-tabs" role="tablist">
        {(['parameters', 'analyze', 'runs'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={activeTab === tab}
            className={activeTab === tab ? 'active' : ''}
            onClick={() => onTabChange(tab)}
          >
            {t.research.tabs[tab]}
            {tab === 'runs' && runs.length > 0 ? ` (${runs.length})` : ''}
          </button>
        ))}
      </div>

      {activeTab === 'parameters' && (
        <>
          {/* Operating conditions + corpus p10-p90 */}
          <section className="card">
            <div className="row-between">
              <h3>{t.research.sections.operating}</h3>
              <span className="pill">{t.research.provenanceTags[config.provenance]}</span>
            </div>

            <div className="segmented full-width">
              <button
                type="button"
                className={config.fidelity === 'L0' ? 'active' : ''}
                onClick={() => handleFidelityChange('L0')}
              >
                L0 (Circuit)
              </button>
              <button
                type="button"
                className={config.fidelity === 'L1' ? 'active' : ''}
                onClick={() => handleFidelityChange('L1')}
              >
                L1 (Coupled COD + BV)
              </button>
            </div>

            <div className="segmented full-width" style={{ marginTop: 8 }}>
              <button
                type="button"
                className={config.flowRateM3PerS === 0 ? 'active' : ''}
                onClick={() => sim.updateConfig({ flowRateM3PerS: 0 })}
              >
                {t.parameters.batchMode}
              </button>
              <button
                type="button"
                className={config.flowRateM3PerS > 0 ? 'active' : ''}
                onClick={() => sim.updateConfig({ flowRateM3PerS: 1.5e-8 })}
              >
                {t.parameters.continuousMode}
              </button>
            </div>

            <label className="slider-field">
              <div className="slider-header">
                <span>{t.parameters.externalResistance}</span>
                <strong>
                  {Number.isFinite(config.externalResistanceOhm)
                    ? `${Math.round(config.externalResistanceOhm)} ${t.units.ohms}`
                    : 'OCV (∞)'}
                </strong>
              </div>
              <input
                type="range"
                min={10}
                max={3000}
                step={10}
                value={Number.isFinite(config.externalResistanceOhm) ? config.externalResistanceOhm : 3000}
                onChange={(e) => sim.updateConfig({ externalResistanceOhm: Number(e.target.value) })}
              />
              <CorpusRangeHint
                range={CORPUS_RANGES.externalResistanceOhm}
                snapLabel={t.parameters.snapMedian}
                onSnapMedian={() =>
                  sim.updateConfig({ externalResistanceOhm: CORPUS_RANGES.externalResistanceOhm.p50 })
                }
              />
            </label>

            <label className="slider-field">
              <div className="slider-header">
                <span>{t.parameters.temperature}</span>
                <strong>
                  {tempC.toFixed(1)} {t.units.celsius} ({config.temperatureK.toFixed(1)} {t.units.kelvin})
                </strong>
              </div>
              <input
                type="range"
                min={10}
                max={45}
                step={0.5}
                value={tempC}
                onChange={(e) =>
                  sim.updateConfig({
                    temperatureK: UnitConversions.celsiusToKelvin(Number(e.target.value)),
                  })
                }
              />
              <CorpusRangeHint
                range={CORPUS_RANGES.temperatureC}
                snapLabel={t.parameters.snapMedian}
                onSnapMedian={() =>
                  sim.updateConfig({
                    temperatureK: UnitConversions.celsiusToKelvin(CORPUS_RANGES.temperatureC.p50),
                  })
                }
              />
            </label>

            <label className="slider-field">
              <div className="slider-header">
                <span>{t.parameters.ph}</span>
                <strong>{config.ph.toFixed(1)}</strong>
              </div>
              <input
                type="range"
                min={4.5}
                max={9.5}
                step={0.1}
                value={config.ph}
                onChange={(e) => sim.updateConfig({ ph: Number(e.target.value) })}
              />
              <CorpusRangeHint
                range={CORPUS_RANGES.ph}
                snapLabel={t.parameters.snapMedian}
                onSnapMedian={() => sim.updateConfig({ ph: CORPUS_RANGES.ph.p50 })}
              />
            </label>

            <label className="slider-field">
              <div className="slider-header">
                <span>{t.parameters.initialCod}</span>
                <strong>
                  {codMgL.toFixed(0)} {t.units.mgPerL}
                </strong>
              </div>
              <input
                type="range"
                min={100}
                max={4000}
                step={50}
                value={codMgL}
                onChange={(e) =>
                  sim.reset({
                    ...config,
                    initialCodKgPerM3: UnitConversions.mgPerLToKgPerM3(Number(e.target.value)),
                    influentCodKgPerM3: UnitConversions.mgPerLToKgPerM3(Number(e.target.value)),
                  })
                }
              />
              <CorpusRangeHint
                range={CORPUS_RANGES.codMgL}
                snapLabel={t.parameters.snapMedian}
                onSnapMedian={() =>
                  sim.reset({
                    ...config,
                    initialCodKgPerM3: UnitConversions.mgPerLToKgPerM3(CORPUS_RANGES.codMgL.p50),
                    influentCodKgPerM3: UnitConversions.mgPerLToKgPerM3(CORPUS_RANGES.codMgL.p50),
                  })
                }
              />
            </label>

            <label className="slider-field">
              <div className="slider-header">
                <span>{t.parameters.electrolyteConductivity}</span>
                <strong>
                  {config.electrolyteConductivitySPerM.toFixed(2)} {t.units.siemensPerM}
                </strong>
              </div>
              <input
                type="range"
                min={0.15}
                max={2.5}
                step={0.05}
                value={config.electrolyteConductivitySPerM}
                onChange={(e) =>
                  sim.updateConfig({ electrolyteConductivitySPerM: Number(e.target.value) })
                }
              />
            </label>
          </section>

          {/* Materials catalog (Messai-io/MESS-Materials CC BY 4.0) */}
          <section className="card">
            <h3>{t.research.sections.materials}</h3>

            <label className="select-field">
              <span>{t.parameters.anodeMaterial}</span>
              <select
                value={config.anodeMaterialId}
                onChange={(e) => sim.updateConfig({ anodeMaterialId: e.target.value })}
              >
                {ANODE_MATERIALS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} (${m.costPerSquareMeter}/m²)
                  </option>
                ))}
              </select>
              <small className="catalog-note">
                {anodeMat.notes} — <em>{anodeMat.reference}</em>
              </small>
            </label>

            <label className="select-field">
              <span>{t.parameters.surfaceTreatment}</span>
              <select
                value={config.surfaceTreatmentId}
                onChange={(e) => sim.updateConfig({ surfaceTreatmentId: e.target.value })}
              >
                {SURFACE_TREATMENTS.map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {tr.name}
                  </option>
                ))}
              </select>
              <small className="catalog-note">
                {treatment.effect} (area ×{treatment.surfaceAreaFactor}, bio ×{treatment.biocompatFactor})
              </small>
            </label>

            <label className="select-field">
              <span>{t.parameters.cathodeMaterial}</span>
              <select
                value={config.cathodeMaterialId}
                onChange={(e) => sim.updateConfig({ cathodeMaterialId: e.target.value })}
              >
                {CATHODE_MATERIALS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} (${m.costPerSquareMeter}/m²)
                  </option>
                ))}
              </select>
              <small className="catalog-note">
                {cathodeMat.notes} — <em>{cathodeMat.reference}</em>
              </small>
              {cathodeMat.warnings.length > 0 && (
                <div className="inline-warn">{cathodeMat.warnings[0]}</div>
              )}
            </label>

            {config.topology === 'dual-chamber-hcell' && (
              <label className="select-field">
                <span>{t.parameters.membraneType}</span>
                <select
                  value={config.membraneMaterialId}
                  onChange={(e) => sim.updateConfig({ membraneMaterialId: e.target.value })}
                >
                  {MEMBRANE_MATERIALS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {locale === 'pl' ? m.namePl : m.name}
                    </option>
                  ))}
                </select>
                <small className="catalog-note">
                  ASR {(membrane.areaSpecificResistanceOhmM2 * 1e4).toFixed(0)} Ω·cm² —{' '}
                  <em>{membrane.reference}</em>
                </small>
              </label>
            )}
          </section>

          {/* Biology catalog (Messai-io/MESS-Microbes MIT) */}
          <section className="card">
            <h3>{t.research.sections.biology}</h3>
            <label className="select-field">
              <span>{t.parameters.microbeSpecies}</span>
              <select
                value={config.microbeId}
                onChange={(e) => sim.updateConfig({ microbeId: e.target.value })}
              >
                {MICROBE_CATALOG.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.scientificName} ({m.electrogenStrength})
                  </option>
                ))}
              </select>
              <small className="catalog-note">
                {microbe.eetMechanism} · T: {microbe.tempMinC}–{microbe.tempMaxC} °C (opt {microbe.tempOptC} °C) ·
                pH: {microbe.phMin}–{microbe.phMax} (opt {microbe.phOpt})
              </small>
            </label>
          </section>

          {/* Chamber + Spacing Parametric Geometry Designer */}
          <section className="card">
            <div className="row-between">
              <h3>{t.research.sections.geometry}</h3>
              <span className="pill">
                {volumeMl.toFixed(0)} {t.units.milliliters} · A/V {snapshot.areaToVolumeRatioPerM.toFixed(1)}{' '}
                {t.units.perMeter}
              </span>
            </div>

            <label className="slider-field">
              <div className="slider-header">
                <span>{t.parameters.electrodeSpacing}</span>
                <strong>
                  {spacingCm.toFixed(1)} {t.units.centimeters}
                </strong>
              </div>
              <input
                type="range"
                min={0.8}
                max={10.0}
                step={0.2}
                value={spacingCm}
                onChange={(e) => sim.updateConfig({ electrodeSpacingM: Number(e.target.value) / 100 })}
              />
              <CorpusRangeHint
                range={CORPUS_RANGES.electrodeSpacingCm}
                snapLabel={t.parameters.snapMedian}
                onSnapMedian={() =>
                  sim.updateConfig({ electrodeSpacingM: CORPUS_RANGES.electrodeSpacingCm.p50 / 100 })
                }
              />
            </label>

            <label className="slider-field">
              <div className="slider-header">
                <span>{t.parameters.electrodeArea}</span>
                <strong>
                  {areaCm2.toFixed(0)} {t.units.squareCm}
                </strong>
              </div>
              <input
                type="range"
                min={4}
                max={120}
                step={2}
                value={areaCm2}
                onChange={(e) => sim.updateConfig({ electrodeAreaM2: Number(e.target.value) / 10000 })}
              />
              <CorpusRangeHint
                range={CORPUS_RANGES.electrodeAreaCm2}
                snapLabel={t.parameters.snapMedian}
                onSnapMedian={() =>
                  sim.updateConfig({ electrodeAreaM2: CORPUS_RANGES.electrodeAreaCm2.p50 / 10000 })
                }
              />
            </label>

            <div className="geo-triplet">
              <label className="slider-field">
                <div className="slider-header">
                  <span>{t.parameters.chamberWidth}</span>
                  <strong>{(config.geometry.widthM * 100).toFixed(1)} cm</strong>
                </div>
                <input
                  type="range"
                  min={4}
                  max={14}
                  step={0.5}
                  value={config.geometry.widthM * 100}
                  onChange={(e) =>
                    sim.updateConfig({
                      geometry: { ...config.geometry, widthM: Number(e.target.value) / 100 },
                    })
                  }
                />
              </label>

              <label className="slider-field">
                <div className="slider-header">
                  <span>{t.parameters.chamberHeight}</span>
                  <strong>{(config.geometry.heightM * 100).toFixed(1)} cm</strong>
                </div>
                <input
                  type="range"
                  min={4}
                  max={14}
                  step={0.5}
                  value={config.geometry.heightM * 100}
                  onChange={(e) =>
                    sim.updateConfig({
                      geometry: { ...config.geometry, heightM: Number(e.target.value) / 100 },
                    })
                  }
                />
              </label>

              <label className="slider-field">
                <div className="slider-header">
                  <span>{t.parameters.chamberDepth}</span>
                  <strong>{(config.geometry.depthM * 100).toFixed(1)} cm</strong>
                </div>
                <input
                  type="range"
                  min={4}
                  max={14}
                  step={0.5}
                  value={config.geometry.depthM * 100}
                  onChange={(e) =>
                    sim.updateConfig({
                      geometry: { ...config.geometry, depthM: Number(e.target.value) / 100 },
                    })
                  }
                />
              </label>
            </div>

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={config.deriveInternalResistance}
                onChange={(e) => sim.updateConfig({ deriveInternalResistance: e.target.checked })}
              />
              <span>
                {t.parameters.deriveResistance} ({snapshot.outputs.effectiveInternalResistanceOhm.toFixed(1)} Ω)
              </span>
            </label>
          </section>
        </>
      )}

      {activeTab === 'analyze' && (
        <>
          <section className="card">
            <h3>{t.research.lossBreakdown}</h3>
            <LossBreakdownChart
              lossBreakdown={snapshot.outputs.lossBreakdown}
              ohmicBreakdown={snapshot.outputs.ohmicBreakdown}
              t={t}
            />
          </section>

          <section className="card">
            <div className="row-between">
              <h3>{t.research.polarizationSweep}</h3>
              <button type="button" className="btn-small" onClick={() => sim.runAnalytics()}>
                ↻
              </button>
            </div>
            <PolarizationChart
              points={polarization}
              voltageLabel={t.metrics.voltage}
              powerLabel={t.metrics.powerDensity}
            />
          </section>

          <section className="card">
            <h3>{t.research.sensitivityTornado}</h3>
            <SensitivityTornadoChart bars={sensitivity} t={t} />
          </section>

          <section className="card">
            <TimeSeriesChart
              history={history}
              powerLabel={t.metrics.powerDensity}
              codLabel={t.metrics.codRemaining}
            />
          </section>

          <section className="card">
            <h3>{t.research.physicsChecks}</h3>
            <ul className="checks-list">
              {physicsChecks.map((chk) => (
                <li key={chk.id} className={chk.passed ? 'check-pass' : 'check-warn'}>
                  <span>{chk.passed ? '✓' : '!'}</span>
                  <span>{chk.detail}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="card">
            <h3>{t.research.conservationLedger}</h3>
            <div className="metrics-table">
              <div>
                <span>{t.metrics.openCircuitVoltage}</span>
                <strong>{(snapshot.outputs.reversibleVoltageV * 1000).toFixed(1)} mV</strong>
              </div>
              <div>
                <span>{t.metrics.internalResistance}</span>
                <strong>{snapshot.outputs.effectiveInternalResistanceOhm.toFixed(1)} Ω</strong>
              </div>
              <div>
                <span>{t.metrics.codRemaining}</span>
                <strong>{snapshot.state.codKgPerM3.toFixed(4)} {t.units.kgCodPerM3}</strong>
              </div>
              <div>
                <span>{t.metrics.codRemoved}</span>
                <strong>{(snapshot.codRemovalFraction * 100).toFixed(1)} %</strong>
              </div>
              <div>
                <span>{t.metrics.cumulativeEnergy}</span>
                <strong>
                  {(UnitConversions.joulesToWh(snapshot.state.cumulativeEnergyJ) * 1000).toFixed(3)} mWh
                </strong>
              </div>
              <div>
                <span>COD Balance Residual</span>
                <strong>{snapshot.massBalanceResidualKg.toExponential(2)} kg</strong>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="export-row-3">
              <button type="button" onClick={handleExportJson}>
                {t.research.exportJson}
              </button>
              <button type="button" onClick={handleExportCsv}>
                {t.research.exportCsv}
              </button>
              <button type="button" onClick={() => fileInputRef.current?.click()}>
                {t.research.importManifest}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json"
                style={{ display: 'none' }}
                onChange={(e) => {
                  void handleImportManifest(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>
            {importError && <div className="inline-warn" style={{ marginTop: 8 }}>{importError}</div>}
          </section>
        </>
      )}

      {activeTab === 'runs' && (
        <RunsCompareTab
          runs={runs}
          slotAId={slotAId}
          slotBId={slotBId}
          onSaveCurrent={onSaveCurrentRun}
          onQuickPairCompare={onQuickPairCompare}
          onAssignA={onAssignA}
          onAssignB={onAssignB}
          onLoadRun={onLoadRun}
          onDeleteRun={onDeleteRun}
          t={t}
        />
      )}
    </div>
  );
}
