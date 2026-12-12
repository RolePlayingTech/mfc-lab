import { useRef, useState } from 'react';
import { CORPUS_RANGES } from '../../data/catalogs/corpusRanges.ts';
import {
  ANODE_MATERIALS,
  ANODE_SURFACE_TREATMENTS,
  CATALOG_SCHEMA_VERSION,
  CATHODE_MATERIALS,
  getAnodeMaterial,
  getAnodeSurfaceTreatment,
  getCathodeMaterial,
  getDefaultGdlForTopology,
  getMembraneMaterial,
  MEMBRANE_MATERIALS,
} from '../../data/catalogs/materials.ts';
import { getMicrobe, MICROBE_CATALOG } from '../../data/catalogs/microbes.ts';
import {
  deriveTafelSlopeMvPerDecade,
  type ProvenancedQuantity,
} from '../../data/catalogs/provenance.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import type { ReactorPartId } from '../../scene/types.ts';
import { UnitConversions } from '../../simulation/constants.ts';
import { buildManifestCatalogProvenance } from '../../simulation/engine.ts';
import {
  parseImportedManifestConfig,
  serializeSimulationJson,
} from '../../simulation/serialization.ts';
import {
  CURRENT_SCHEMA_VERSION,
  type ExperimentManifest,
  type ModelFidelity,
  type SavedRun,
} from '../../simulation/types.ts';
import type { SimulationController } from '../../worker/useSimulationWorker.ts';
import { PART_EXPLANATIONS } from '../lab/partExplanations.ts';
import {
  CorpusRangeHint,
  LossBreakdownChart,
  PolarizationChart,
  SensitivityTornadoChart,
} from './MiniCharts.tsx';
import { RunsCompareTab } from './RunsCompareTab.tsx';

export type ResearchTabId = 'parameters' | 'analyze' | 'runs';

interface ResearchPanelProps {
  sim: SimulationController;
  t: TranslationDictionary;
  locale: Locale;
  activeTab: ResearchTabId;
  onTabChange: (tab: ResearchTabId) => void;
  selectedPart: ReactorPartId | null;
  onClearSelectedPart: () => void;
  onScrollToExperiment: () => void;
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

function formatCompactNumber(v: number): string {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  const abs = Math.abs(v);
  if (abs < 1e-2 || abs >= 1e5) return v.toExponential(2);
  if (abs >= 100) return v.toFixed(0);
  if (abs >= 10) return v.toFixed(1);
  return String(Number(v.toPrecision(3)));
}

interface ProvenanceRowItem {
  readonly key: string;
  readonly label: string;
  readonly quantity: ProvenancedQuantity;
  readonly extraNote?: string;
}

interface ProvenanceDrawerProps {
  testId: string;
  t: TranslationDictionary;
  badgeText?: string;
  metaItems?: readonly { label: string; value: string }[];
  rows: readonly ProvenanceRowItem[];
  footerSource: string;
  footerLicense: string;
  footnote?: string;
}

function ProvenanceDrawer({
  testId,
  t,
  badgeText,
  metaItems,
  rows,
  footerSource,
  footerLicense,
  footnote,
}: ProvenanceDrawerProps) {
  const pi = t.research.provenanceInspector;
  return (
    <details className="provenance-drawer" data-testid={testId}>
      <summary className="provenance-summary">
        <span className="provenance-summary-title">{pi.toggleLabel}</span>
        <span className="provenance-summary-badges">
          {badgeText && <span className="prov-chip">{badgeText}</span>}
          <span className="prov-chip">
            {pi.schemaBadgePrefix} v{CATALOG_SCHEMA_VERSION}
          </span>
        </span>
      </summary>
      <div className="provenance-body">
        {metaItems && metaItems.length > 0 && (
          <div className="provenance-meta-grid">
            {metaItems.map((item) => (
              <div className="provenance-meta-item" key={item.label}>
                <span className="prov-meta-label">{item.label}:</span>{' '}
                <span className="prov-meta-val">{item.value}</span>
              </div>
            ))}
          </div>
        )}
        <div className="provenance-rows">
          {rows.map(({ key, label, quantity, extraNote }) => {
            const isUnknown = quantity.status === 'unknown' || quantity.value === null;
            const unitSuffix = quantity.unit === '1' ? '[-]' : quantity.unit;
            const valueDisplay = isUnknown
              ? pi.unknownValue
              : `${formatCompactNumber(quantity.value!)} ${unitSuffix}`;
            const rangeDisplay =
              quantity.range !== undefined
                ? `[${formatCompactNumber(quantity.range[0])}–${formatCompactNumber(quantity.range[1])}]`
                : null;
            const isInfoOnly = !quantity.contextOnly && quantity.basis === 'BET_N2';
            return (
              <div className="provenance-row" key={key} data-prov-key={key}>
                <div className="provenance-row-top">
                  <span className="prov-prop-name">{label}</span>
                  <span
                    className={`prov-status-badge prov-status-${quantity.status}`}
                    data-prov-status={quantity.status}
                  >
                    {pi.statuses[quantity.status]}
                  </span>
                </div>
                <div className="provenance-row-val">
                  <strong className={isUnknown ? 'prov-val-unknown' : 'prov-val-num'}>
                    {valueDisplay}
                  </strong>
                  {rangeDisplay && <span className="prov-range">{rangeDisplay}</span>}
                  <span className="prov-basis-tag">{pi.bases[quantity.basis]}</span>
                  {quantity.contextOnly && (
                    <span className="prov-guard-tag prov-guard-context">{pi.contextOnlyTag}</span>
                  )}
                  {isInfoOnly && (
                    <span className="prov-guard-tag prov-guard-info">{pi.infoOnlyTag}</span>
                  )}
                </div>
                {extraNote && <div className="prov-extra-note">{extraNote}</div>}
              </div>
            );
          })}
        </div>
        {footnote && <div className="provenance-footnote">{footnote}</div>}
        <div className="provenance-footer">
          <span>
            <strong>{pi.sourceLabel}:</strong> {footerSource}
          </span>
          <span>
            <strong>{pi.licenseLabel}:</strong> {footerLicense}
          </span>
        </div>
      </div>
    </details>
  );
}

export function ResearchPanel({
  sim,
  t,
  locale,
  activeTab,
  onTabChange,
  selectedPart,
  onClearSelectedPart,
  onScrollToExperiment,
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
  const { liveConfig: config, reference } = sim;
  const { snapshot, polarization, sensitivity, sanityChecks } = reference;

  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [lastFiniteResistanceOhm, setLastFiniteResistanceOhm] = useState<number>(() =>
    Number.isFinite(config.externalResistanceOhm) ? config.externalResistanceOhm : 150
  );

  const isL0 = config.fidelity === 'L0';
  const isOpenCircuit = !Number.isFinite(config.externalResistanceOhm);
  const isContinuous = config.flowRateM3PerS > 1e-15;

  const tempC = UnitConversions.kelvinToCelsius(config.temperatureK);
  const roundedKelvin = Math.round(config.temperatureK * 10) / 10;
  const codMgL = UnitConversions.kgPerM3ToMgPerL(config.initialCodKgPerM3);
  const influentCodMgL = UnitConversions.kgPerM3ToMgPerL(config.influentCodKgPerM3);
  const areaCm2 = config.electrodeAreaM2 * 10000;
  const spacingCm = config.electrodeSpacingM * 100;
  const volumeMl = config.anodeVolumeM3 * 1e6;

  const anodeMat = getAnodeMaterial(config.anodeMaterialId);
  const cathodeMat = getCathodeMaterial(config.cathodeMaterialId);
  const treatment = getAnodeSurfaceTreatment(config.surfaceTreatmentId);
  const membrane = getMembraneMaterial(config.membraneMaterialId);
  const microbe = getMicrobe(config.microbeId);
  const defaultGdl = getDefaultGdlForTopology(config.topology);
  const cathodeImpliedTafelMv =
    cathodeMat.transferCoefficientAlpha.value !== null
      ? deriveTafelSlopeMvPerDecade(cathodeMat.transferCoefficientAlpha.value, 298.15)
      : null;

  const handleFidelityChange = (fidelity: ModelFidelity) => {
    sim.updateLiveConfig({ fidelity });
  };

  const handleToggleOcv = () => {
    if (isOpenCircuit) {
      sim.updateLiveConfig({ externalResistanceOhm: lastFiniteResistanceOhm });
    } else {
      if (Number.isFinite(config.externalResistanceOhm)) {
        setLastFiniteResistanceOhm(config.externalResistanceOhm);
      }
      sim.updateLiveConfig({ externalResistanceOhm: Number.POSITIVE_INFINITY });
    }
  };

  const handleExportJson = () => {
    const manifest: ExperimentManifest = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      catalogSchemaVersion: CATALOG_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      kind: 'reference',
      config,
      catalogProvenance: buildManifestCatalogProvenance(config),
      latestSnapshot: snapshot,
      polarization,
    };
    downloadBlob(
      `mfc-lab-${config.topology}-manifest.json`,
      serializeSimulationJson(manifest, 2),
      'application/json'
    );
  };

  const handleExportPolarizationCsv = () => {
    const header =
      'external_resistance_ohm,current_A,current_density_A_m2,voltage_V,power_W,power_density_W_m2\n';
    const rows = polarization
      .map(
        (p) =>
          `${Number.isFinite(p.externalResistanceOhm) ? p.externalResistanceOhm.toFixed(2) : 'Infinity'},${p.currentA.toExponential(5)},${p.currentDensityApm2.toExponential(5)},${p.voltageV.toExponential(5)},${p.powerW.toExponential(5)},${p.powerDensityWpm2.toExponential(5)}`
      )
      .join('\n');
    downloadBlob(`mfc-lab-${config.topology}-polarization.csv`, header + rows, 'text/csv');
  };

  const handleImportManifest = async (file: File | undefined) => {
    if (!file) return;
    setImportError(null);
    const result = parseImportedManifestConfig(await file.text(), config);
    if (!result.ok || !result.config) {
      setImportError(
        result.errors.length > 0
          ? `${t.warnings.invalidManifest} (${result.errors.join('; ')})`
          : t.warnings.invalidManifest
      );
      return;
    }
    sim.setLiveConfig(result.config);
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

      {selectedPart && (
        <section className="card card-accent part-inspector-card" data-testid="part-inspector-card">
          <div className="row-between">
            <h4>{t.reactorParts[selectedPart]}</h4>
            <button
              type="button"
              className="btn-small"
              aria-label={t.reactorParts.closeInspector}
              onClick={onClearSelectedPart}
            >
              ×
            </button>
          </div>
          <p className="anatomy-text">{PART_EXPLANATIONS[locale][selectedPart]}</p>
        </section>
      )}

      {activeTab === 'parameters' && (
        <>
          {/* Operating conditions + corpus p10-p90 */}
          <section className="card">
            <div className="row-between">
              <h3>{t.research.sections.operating}</h3>
              <span className="pill">{t.research.provenanceTags[config.provenance]}</span>
            </div>

            <div className="segmented full-width" role="group" aria-label={t.research.fidelitySelector}>
              <button
                type="button"
                className={config.fidelity === 'L0' ? 'active' : ''}
                aria-pressed={config.fidelity === 'L0'}
                onClick={() => handleFidelityChange('L0')}
              >
                {t.parameters.fidelityL0Option}
              </button>
              <button
                type="button"
                className={config.fidelity === 'L1' ? 'active' : ''}
                aria-pressed={config.fidelity === 'L1'}
                onClick={() => handleFidelityChange('L1')}
              >
                {t.parameters.fidelityL1Option}
              </button>
            </div>

            {isL0 && <div className="inline-info">{t.parameters.l0ControlsDisabledNote}</div>}

            <div
              className={`segmented full-width ${isL0 ? 'control-disabled' : ''}`}
              role="group"
              aria-label={t.parameters.operationMode}
              style={{ marginTop: 8 }}
            >
              <button
                type="button"
                disabled={isL0}
                className={!isContinuous ? 'active' : ''}
                aria-pressed={!isContinuous}
                onClick={() => sim.updateLiveConfig({ flowRateM3PerS: 0 })}
              >
                {t.parameters.batchMode}
              </button>
              <button
                type="button"
                disabled={isL0}
                className={isContinuous ? 'active' : ''}
                aria-pressed={isContinuous}
                onClick={() =>
                  sim.updateLiveConfig({ flowRateM3PerS: config.anodeVolumeM3 / (16 * 3600) })
                }
              >
                {t.parameters.continuousMode}
              </button>
            </div>

            <div className="slider-field">
              <div className="slider-header">
                <span>{t.parameters.externalResistance}</span>
                <div className="header-right-inline">
                  <strong>
                    {isOpenCircuit
                      ? t.parameters.openCircuitToggle
                      : `${Math.round(config.externalResistanceOhm)} ${t.units.ohms}`}
                  </strong>
                  <button
                    type="button"
                    className={`btn-snap ocv-toggle ${isOpenCircuit ? 'active' : ''}`}
                    aria-pressed={isOpenCircuit}
                    onClick={handleToggleOcv}
                  >
                    {t.parameters.openCircuitToggle}
                  </button>
                </div>
              </div>
              <input
                type="range"
                aria-label={t.parameters.externalResistance}
                data-testid="r-ext-slider"
                min={10}
                max={3000}
                step={10}
                disabled={isOpenCircuit}
                value={isOpenCircuit ? lastFiniteResistanceOhm : config.externalResistanceOhm}
                onChange={(e) => {
                  const nextResistance = Number(e.target.value);
                  if (Number.isFinite(nextResistance)) {
                    setLastFiniteResistanceOhm(nextResistance);
                  }
                  sim.updateLiveConfig({ externalResistanceOhm: nextResistance });
                }}
              />
              <CorpusRangeHint
                range={CORPUS_RANGES.externalResistanceOhm}
                snapLabel={t.parameters.snapMedian}
                onSnapMedian={() => {
                  const median = CORPUS_RANGES.externalResistanceOhm.p50;
                  setLastFiniteResistanceOhm(median);
                  sim.updateLiveConfig({ externalResistanceOhm: median });
                }}
              />
            </div>

            {isL0 && (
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
                  onChange={(e) =>
                    sim.updateLiveConfig({ internalResistanceOhm: Number(e.target.value) })
                  }
                />
              </label>
            )}

            <label className={`slider-field ${isL0 ? 'control-disabled' : ''}`}>
              <div className="slider-header">
                <span>{t.parameters.temperature}</span>
                <strong>
                  {tempC.toFixed(1)} {t.units.celsius} ({roundedKelvin.toFixed(1)} {t.units.kelvin})
                </strong>
              </div>
              <input
                type="range"
                min={10}
                max={45}
                step={0.5}
                disabled={isL0}
                value={tempC}
                onChange={(e) =>
                  sim.updateLiveConfig({
                    temperatureK: UnitConversions.celsiusToKelvin(Number(e.target.value)),
                  })
                }
              />
              <CorpusRangeHint
                range={CORPUS_RANGES.temperatureC}
                snapLabel={t.parameters.snapMedian}
                disabled={isL0}
                onSnapMedian={() =>
                  sim.updateLiveConfig({
                    temperatureK: UnitConversions.celsiusToKelvin(CORPUS_RANGES.temperatureC.p50),
                  })
                }
              />
            </label>

            <label className={`slider-field ${isL0 ? 'control-disabled' : ''}`}>
              <div className="slider-header">
                <span>{t.parameters.ph}</span>
                <strong>{config.ph.toFixed(1)}</strong>
              </div>
              <input
                type="range"
                min={4.5}
                max={9.5}
                step={0.1}
                disabled={isL0}
                value={config.ph}
                onChange={(e) => sim.updateLiveConfig({ ph: Number(e.target.value) })}
              />
              <CorpusRangeHint
                range={CORPUS_RANGES.ph}
                snapLabel={t.parameters.snapMedian}
                disabled={isL0}
                onSnapMedian={() => sim.updateLiveConfig({ ph: CORPUS_RANGES.ph.p50 })}
              />
            </label>

            <label className={`slider-field ${isL0 ? 'control-disabled' : ''}`}>
              <div className="slider-header">
                <span>{t.parameters.initialCod}</span>
                <strong>
                  {codMgL.toFixed(0)} {t.units.mgPerL}
                </strong>
              </div>
              <input
                type="range"
                data-testid="initial-cod-slider"
                min={100}
                max={4000}
                step={50}
                disabled={isL0}
                value={codMgL}
                onChange={(e) => {
                  const kgPerM3 = UnitConversions.mgPerLToKgPerM3(Number(e.target.value));
                  sim.updateLiveConfig({
                    initialCodKgPerM3: kgPerM3,
                    influentCodKgPerM3: kgPerM3,
                  });
                }}
              />
              <CorpusRangeHint
                range={CORPUS_RANGES.codMgL}
                snapLabel={t.parameters.snapMedian}
                disabled={isL0}
                onSnapMedian={() => {
                  const kgPerM3 = UnitConversions.mgPerLToKgPerM3(CORPUS_RANGES.codMgL.p50);
                  sim.updateLiveConfig({
                    initialCodKgPerM3: kgPerM3,
                    influentCodKgPerM3: kgPerM3,
                  });
                }}
              />
            </label>

            {!isL0 && isContinuous && (
              <label className="slider-field">
                <div className="slider-header">
                  <span>{t.parameters.influentCod}</span>
                  <strong>
                    {influentCodMgL.toFixed(0)} {t.units.mgPerL}
                  </strong>
                </div>
                <input
                  type="range"
                  data-testid="influent-cod-slider"
                  min={100}
                  max={4000}
                  step={50}
                  value={influentCodMgL}
                  onChange={(e) =>
                    sim.updateLiveConfig({
                      influentCodKgPerM3: UnitConversions.mgPerLToKgPerM3(Number(e.target.value)),
                    })
                  }
                />
              </label>
            )}

            <label
              className={`slider-field ${isL0 || !config.deriveInternalResistance ? 'control-disabled' : ''}`}
            >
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
                disabled={isL0 || !config.deriveInternalResistance}
                value={config.electrolyteConductivitySPerM}
                onChange={(e) =>
                  sim.updateLiveConfig({ electrolyteConductivitySPerM: Number(e.target.value) })
                }
              />
            </label>
          </section>

          {/* Materials catalog (Messai-io/MESS-Materials CC BY 4.0) */}
          <section className={`card ${isL0 ? 'control-disabled' : ''}`}>
            <h3>{t.research.sections.materials}</h3>

            <div className="select-field">
              <label htmlFor="select-anode-material">{t.parameters.anodeMaterial}</label>
              <select
                id="select-anode-material"
                disabled={isL0}
                value={config.anodeMaterialId}
                onChange={(e) => sim.updateLiveConfig({ anodeMaterialId: e.target.value })}
              >
                {ANODE_MATERIALS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} (${m.costPerSquareMeterUsd.value ?? '—'}/m²)
                  </option>
                ))}
              </select>
              <small className="catalog-note">
                {anodeMat.notes} — <em>{anodeMat.reference}</em>
              </small>
              {anodeMat.warnings.length > 0 && (
                <div className="inline-warn">{anodeMat.warnings[0]}</div>
              )}
              <ProvenanceDrawer
                testId="provenance-drawer-anode"
                t={t}
                badgeText={t.research.provenanceInspector.structureClasses[anodeMat.structureClass]}
                metaItems={[
                  {
                    label: t.research.provenanceInspector.structureLabel,
                    value: t.research.provenanceInspector.structureClasses[anodeMat.structureClass],
                  },
                ]}
                rows={[
                  {
                    key: 'bioAccessibleAreaFactor',
                    label: t.research.provenanceInspector.fields.bioAccessibleArea,
                    quantity: anodeMat.bioAccessibleAreaFactor,
                  },
                  {
                    key: 'betSpecificAreaM2PerG',
                    label: t.research.provenanceInspector.fields.betArea,
                    quantity: anodeMat.betSpecificAreaM2PerG,
                  },
                  {
                    key: 'volumetricSurfaceAreaM2PerM3',
                    label: t.research.provenanceInspector.fields.volumetricArea,
                    quantity: anodeMat.volumetricSurfaceAreaM2PerM3,
                  },
                  {
                    key: 'porosity',
                    label: t.research.provenanceInspector.fields.porosity,
                    quantity: anodeMat.porosity,
                  },
                  {
                    key: 'bulkSolidConductivitySPerM',
                    label: t.research.provenanceInspector.fields.bulkConductivity,
                    quantity: anodeMat.bulkSolidConductivitySPerM,
                  },
                  {
                    key: 'effectivePorousConductivitySPerM',
                    label: t.research.provenanceInspector.fields.effectivePorousConductivity,
                    quantity: anodeMat.effectivePorousConductivitySPerM,
                  },
                  {
                    key: 'wettingContactAngleDeg',
                    label: t.research.provenanceInspector.fields.wettingAngle,
                    quantity: anodeMat.wettingContactAngleDeg,
                  },
                  {
                    key: 'biocompatibility',
                    label: t.research.provenanceInspector.fields.biocompatibility,
                    quantity: anodeMat.biocompatibility,
                  },
                  {
                    key: 'attachmentAffinity',
                    label: t.research.provenanceInspector.fields.attachmentAffinity,
                    quantity: anodeMat.attachmentAffinity,
                  },
                  {
                    key: 'areaSpecificResistanceOhmM2',
                    label: t.research.provenanceInspector.fields.projectedAsr,
                    quantity: anodeMat.areaSpecificResistanceOhmM2,
                  },
                  {
                    key: 'exchangeCurrentDensityApm2',
                    label: t.research.provenanceInspector.fields.projectedI0,
                    quantity: anodeMat.exchangeCurrentDensityApm2,
                  },
                  {
                    key: 'reportedPeakPowerContextMWPerM2',
                    label: t.research.provenanceInspector.fields.contextPeakPower,
                    quantity: anodeMat.reportedPeakPowerContextMWPerM2,
                  },
                ]}
                footerSource={anodeMat.reference}
                footerLicense={`${anodeMat.license} (Materials Project: Jain et al. 2013)`}
              />
            </div>

            <div className="select-field">
              <label htmlFor="select-surface-treatment">{t.parameters.surfaceTreatment}</label>
              <select
                id="select-surface-treatment"
                disabled={isL0}
                value={config.surfaceTreatmentId}
                onChange={(e) => sim.updateLiveConfig({ surfaceTreatmentId: e.target.value })}
              >
                {ANODE_SURFACE_TREATMENTS.map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {tr.name}
                  </option>
                ))}
              </select>
              <small className="catalog-note">
                {treatment.effect} ({t.parameters.treatmentAreaShort} ×
                {treatment.accessibleAreaMultiplier.value ?? 1}, {t.parameters.treatmentBioShort} ×
                {treatment.attachmentBiocompatFactor.value ?? 1}).{' '}
                {t.parameters.cathodeTreatmentDeferredNote}
              </small>
              <ProvenanceDrawer
                testId="provenance-drawer-treatment"
                t={t}
                badgeText={t.research.provenanceInspector.scopes[treatment.scope]}
                metaItems={[
                  {
                    label: t.research.provenanceInspector.scopeLabel,
                    value: t.research.provenanceInspector.scopes[treatment.scope],
                  },
                ]}
                rows={[
                  {
                    key: 'accessibleAreaMultiplier',
                    label: t.research.provenanceInspector.fields.treatmentAreaFactor,
                    quantity: treatment.accessibleAreaMultiplier,
                  },
                  {
                    key: 'resistanceFactor',
                    label: t.research.provenanceInspector.fields.treatmentResistanceFactor,
                    quantity: treatment.resistanceFactor,
                  },
                  {
                    key: 'attachmentBiocompatFactor',
                    label: t.research.provenanceInspector.fields.treatmentBioFactor,
                    quantity: treatment.attachmentBiocompatFactor,
                  },
                ]}
                footerSource={treatment.reference}
                footerLicense={treatment.license}
              />
            </div>

            <div className="select-field">
              <label htmlFor="select-cathode-material">{t.parameters.cathodeMaterial}</label>
              <select
                id="select-cathode-material"
                disabled={isL0}
                value={config.cathodeMaterialId}
                onChange={(e) => sim.updateLiveConfig({ cathodeMaterialId: e.target.value })}
              >
                {CATHODE_MATERIALS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} (${m.costPerSquareMeterUsd.value ?? '—'}/m²)
                  </option>
                ))}
              </select>
              <small className="catalog-note">
                {cathodeMat.notes} — <em>{cathodeMat.reference}</em>
              </small>
              {cathodeMat.warnings.length > 0 && (
                <div className="inline-warn">{cathodeMat.warnings[0]}</div>
              )}
              <ProvenanceDrawer
                testId="provenance-drawer-cathode"
                t={t}
                badgeText={t.research.provenanceInspector.chemistryClasses[cathodeMat.chemistryClass]}
                metaItems={[
                  {
                    label: t.research.provenanceInspector.formulationLabel,
                    value: cathodeMat.formulationName,
                  },
                  {
                    label: t.research.provenanceInspector.supportLabel,
                    value: cathodeMat.supportMaterial,
                  },
                  {
                    label: t.research.provenanceInspector.preparationLabel,
                    value: cathodeMat.preparationMethod,
                  },
                  {
                    label: t.research.provenanceInspector.orrPathwayLabel,
                    value:
                      cathodeMat.orrElectronPathway === 'mixed_2_4'
                        ? '2e⁻ / 4e⁻'
                        : cathodeMat.orrElectronPathway === 'unknown'
                          ? t.research.provenanceInspector.unknownValue
                          : `${cathodeMat.orrElectronPathway}e⁻`,
                  },
                  {
                    label: t.research.provenanceInspector.defaultGdlLabel,
                    value: `${defaultGdl.name} — ${t.research.provenanceInspector.gdlMetadataTag}`,
                  },
                ]}
                rows={[
                  {
                    key: 'referenceLoadingMgPerCm2',
                    label: t.research.provenanceInspector.fields.catalystLoading,
                    quantity: cathodeMat.referenceLoadingMgPerCm2,
                  },
                  {
                    key: 'ecsaM2PerG',
                    label: t.research.provenanceInspector.fields.ecsa,
                    quantity: cathodeMat.ecsaM2PerG,
                  },
                  {
                    key: 'betSpecificAreaM2PerG',
                    label: t.research.provenanceInspector.fields.betArea,
                    quantity: cathodeMat.betSpecificAreaM2PerG,
                  },
                  {
                    key: 'exchangeCurrentDensityApm2',
                    label: t.research.provenanceInspector.fields.projectedI0,
                    quantity: cathodeMat.exchangeCurrentDensityApm2,
                  },
                  {
                    key: 'transferCoefficientAlpha',
                    label: t.research.provenanceInspector.fields.alphaCathodic,
                    quantity: cathodeMat.transferCoefficientAlpha,
                    extraNote:
                      cathodeImpliedTafelMv !== null
                        ? `${t.research.provenanceInspector.tafelImpliedNotePrefix}: ${cathodeImpliedTafelMv.toFixed(1)} mV/dec`
                        : undefined,
                  },
                  {
                    key: 'areaSpecificResistanceOhmM2',
                    label: t.research.provenanceInspector.fields.projectedAsr,
                    quantity: cathodeMat.areaSpecificResistanceOhmM2,
                  },
                  {
                    key: 'bulkSolidConductivitySPerM',
                    label: t.research.provenanceInspector.fields.bulkConductivity,
                    quantity: cathodeMat.bulkSolidConductivitySPerM,
                  },
                  {
                    key: 'gdlTransferCoeff',
                    label: t.research.provenanceInspector.fields.gdlTransferCoeff,
                    quantity: defaultGdl.measuredOxygenTransferCoeffMPerS,
                  },
                  {
                    key: 'reportedPeakPowerContextMWPerM2',
                    label: t.research.provenanceInspector.fields.contextPeakPower,
                    quantity: cathodeMat.reportedPeakPowerContextMWPerM2,
                  },
                ]}
                footerSource={cathodeMat.reference}
                footerLicense={`${cathodeMat.license} (Materials Project: Jain et al. 2013)`}
              />
            </div>

            {config.topology === 'dual-chamber-hcell' && (
              <div className="select-field">
                <label htmlFor="select-membrane-type">{t.parameters.membraneType}</label>
                <select
                  id="select-membrane-type"
                  disabled={isL0}
                  value={config.membraneMaterialId}
                  onChange={(e) => sim.updateLiveConfig({ membraneMaterialId: e.target.value })}
                >
                  {MEMBRANE_MATERIALS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {locale === 'pl' ? m.namePl : m.name}
                    </option>
                  ))}
                </select>
                <small className="catalog-note">
                  ASR {((membrane.areaSpecificResistanceOhmM2.value ?? 0) * 1e4).toFixed(0)} Ω·cm² —{' '}
                  <em>{membrane.reference}</em>
                </small>
                <ProvenanceDrawer
                  testId="provenance-drawer-membrane"
                  t={t}
                  rows={[
                    {
                      key: 'areaSpecificResistanceOhmM2',
                      label: t.research.provenanceInspector.fields.membraneAsr,
                      quantity: membrane.areaSpecificResistanceOhmM2,
                    },
                    {
                      key: 'oxygenCrossoverFactor',
                      label: t.research.provenanceInspector.fields.membraneCrossover,
                      quantity: membrane.oxygenCrossoverFactor,
                    },
                  ]}
                  footerSource={membrane.reference}
                  footerLicense={membrane.license}
                />
              </div>
            )}
          </section>

          {/* Biology catalog (Messai-io/MESS-Microbes MIT) */}
          <section className={`card ${isL0 ? 'control-disabled' : ''}`}>
            <h3>{t.research.sections.biology}</h3>
            <div className="select-field">
              <label htmlFor="select-microbe-species">{t.parameters.microbeSpecies}</label>
              <select
                id="select-microbe-species"
                disabled={isL0}
                value={config.microbeId}
                onChange={(e) => sim.updateLiveConfig({ microbeId: e.target.value })}
              >
                {MICROBE_CATALOG.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.scientificName} ({m.electrogenStrength})
                  </option>
                ))}
              </select>
              <small className="catalog-note">
                {microbe.eetMechanism} · T: {microbe.tempMinC}–{microbe.tempMaxC} °C (opt{' '}
                {microbe.tempOptC} °C) · pH: {microbe.phMin}–{microbe.phMax} (opt {microbe.phOpt})
              </small>
              <ProvenanceDrawer
                testId="provenance-drawer-microbe"
                t={t}
                badgeText={t.research.provenanceInspector.inoculumTypes[microbe.inoculumType]}
                metaItems={[
                  {
                    label: t.research.provenanceInspector.inoculumTypeLabel,
                    value: t.research.provenanceInspector.inoculumTypes[microbe.inoculumType],
                  },
                  {
                    label: t.research.provenanceInspector.strainLabel,
                    value:
                      microbe.strainIdentifier ??
                      t.research.provenanceInspector.speciesLevelOnly,
                  },
                ]}
                rows={[
                  {
                    key: 'temperatureWindowC',
                    label: t.research.provenanceInspector.fields.tempWindow,
                    quantity: microbe.temperatureWindowC,
                  },
                  {
                    key: 'phWindow',
                    label: t.research.provenanceInspector.fields.phWindow,
                    quantity: microbe.phWindow,
                  },
                  {
                    key: 'midpointPotentialSheV',
                    label: t.research.provenanceInspector.fields.midpointPotential,
                    quantity: microbe.midpointPotentialSheV,
                  },
                  {
                    key: 'activityMultiplier',
                    label: t.research.provenanceInspector.fields.l1UptakeFactor,
                    quantity: microbe.activityMultiplier,
                  },
                  {
                    key: 'ceBonus',
                    label: t.research.provenanceInspector.fields.l1CeFactor,
                    quantity: microbe.ceBonus,
                  },
                  {
                    key: 'maxSpecificGrowthRatePerS',
                    label: t.research.provenanceInspector.fields.muMax,
                    quantity: microbe.maxSpecificGrowthRatePerS,
                  },
                  {
                    key: 'halfSaturationCodKgPerM3',
                    label: t.research.provenanceInspector.fields.halfSatKs,
                    quantity: microbe.halfSaturationCodKgPerM3,
                  },
                ]}
                footerSource={microbe.reference}
                footerLicense={microbe.license}
              />
            </div>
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

            <label className={`slider-field ${isL0 ? 'control-disabled' : ''}`}>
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
                disabled={isL0}
                value={spacingCm}
                onChange={(e) => sim.updateLiveConfig({ electrodeSpacingM: Number(e.target.value) / 100 })}
              />
              <CorpusRangeHint
                range={CORPUS_RANGES.electrodeSpacingCm}
                snapLabel={t.parameters.snapMedian}
                disabled={isL0}
                onSnapMedian={() =>
                  sim.updateLiveConfig({ electrodeSpacingM: CORPUS_RANGES.electrodeSpacingCm.p50 / 100 })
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
                onChange={(e) => sim.updateLiveConfig({ electrodeAreaM2: Number(e.target.value) / 10000 })}
              />
              <CorpusRangeHint
                range={CORPUS_RANGES.electrodeAreaCm2}
                snapLabel={t.parameters.snapMedian}
                onSnapMedian={() =>
                  sim.updateLiveConfig({ electrodeAreaM2: CORPUS_RANGES.electrodeAreaCm2.p50 / 10000 })
                }
              />
            </label>

            <div className={`geo-triplet ${isL0 ? 'control-disabled' : ''}`}>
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
                  disabled={isL0}
                  value={config.geometry.widthM * 100}
                  onChange={(e) =>
                    sim.updateLiveConfig({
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
                  disabled={isL0}
                  value={config.geometry.heightM * 100}
                  onChange={(e) =>
                    sim.updateLiveConfig({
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
                  disabled={isL0}
                  value={config.geometry.depthM * 100}
                  onChange={(e) =>
                    sim.updateLiveConfig({
                      geometry: { ...config.geometry, depthM: Number(e.target.value) / 100 },
                    })
                  }
                />
              </label>
            </div>
            <small className="catalog-note">{t.parameters.geometryVolumeNote}</small>

            <label className={`checkbox-row ${isL0 ? 'control-disabled' : ''}`}>
              <input
                type="checkbox"
                disabled={isL0}
                checked={config.deriveInternalResistance}
                onChange={(e) => sim.updateLiveConfig({ deriveInternalResistance: e.target.checked })}
              />
              <span>
                {t.parameters.deriveResistance} ({snapshot.outputs.effectiveInternalResistanceOhm.toFixed(1)}{' '}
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
                  onChange={(e) =>
                    sim.updateLiveConfig({ internalResistanceOhm: Number(e.target.value) })
                  }
                />
              </label>
            )}
          </section>
        </>
      )}

      {activeTab === 'analyze' && (
        <>
          <div className="inline-info row-between">
            <span>{t.reference.analysisTitle}</span>
            <button type="button" className="btn-snap" onClick={onScrollToExperiment}>
              ↓ {t.app.jumpToExperiment}
            </button>
          </div>

          <section className="card">
            <h3>{t.research.lossBreakdown}</h3>
            <LossBreakdownChart
              lossBreakdown={snapshot.outputs.lossBreakdown}
              ohmicBreakdown={snapshot.outputs.ohmicBreakdown}
              solverStatus={snapshot.outputs.solverStatus}
              t={t}
            />
          </section>

          <section className="card">
            <div className="row-between">
              <h3>{t.research.polarizationSweep}</h3>
              <button
                type="button"
                className="btn-small"
                aria-label={t.research.refreshAnalyticsAria}
                title={t.research.refreshAnalyticsAria}
                onClick={() => sim.refreshReferenceAnalytics()}
              >
                ↻
              </button>
            </div>
            <PolarizationChart
              points={polarization}
              voltageLabel={t.metrics.voltage}
              powerLabel={t.metrics.powerDensity}
              operatingPoint={{
                currentDensityApm2: snapshot.outputs.currentDensityApm2,
                voltageV: snapshot.outputs.voltageV,
                powerDensityWpm2: snapshot.outputs.powerDensityWpm2,
              }}
              t={t}
            />
          </section>

          <section className="card">
            <h3>{t.research.sensitivityTornado}</h3>
            <SensitivityTornadoChart bars={sensitivity} t={t} />
          </section>

          <section className="card">
            <h3>{t.research.physicsChecks}</h3>
            <ul className="checks-list" data-testid="ref-physics-checks">
              {sanityChecks.map((chk) => (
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
                <strong>
                  {(snapshot.outputs.reversibleVoltageV * 1000).toFixed(1)} {t.units.millivolts}
                </strong>
              </div>
              <div>
                <span>{t.metrics.internalResistance}</span>
                <strong>
                  {snapshot.outputs.effectiveInternalResistanceOhm.toFixed(1)} {t.units.ohms}
                </strong>
              </div>
              <div>
                <span>{t.parameters.currentCod}</span>
                <strong>
                  {snapshot.state.codKgPerM3.toFixed(4)} {t.units.kgCodPerM3}
                </strong>
              </div>
              <div>
                <span>{t.metrics.biomass}</span>
                <strong>
                  {(snapshot.state.biomassKgPerM3 * 1000).toFixed(0)} {t.units.mgPerL} (
                  {(snapshot.biofilmCoverage * 100).toFixed(0)}%)
                </strong>
              </div>
              <div>
                <span>{t.metrics.instantaneousCe}</span>
                <strong>
                  {(snapshot.outputs.instantaneousCe * 100).toFixed(1)} {t.units.percent}
                </strong>
              </div>
              <div>
                <span>{t.research.codBalanceResidual}</span>
                <strong>{snapshot.massBalanceResidualKg.toExponential(2)} kg</strong>
              </div>
              <div>
                <span>{t.research.voltageBalanceResidual}</span>
                <strong>
                  {(snapshot.voltageBalanceResidualV * 1000).toFixed(2)} {t.units.millivolts}
                </strong>
              </div>
            </div>
            <p className="catalog-note" style={{ marginTop: 8, marginBottom: 0 }}>
              {t.reference.jumpToTimeExperimentNote}
            </p>
          </section>

          <section className="card">
            <div className="export-row-3">
              <button type="button" onClick={handleExportJson}>
                {t.research.exportJson}
              </button>
              <button type="button" onClick={handleExportPolarizationCsv}>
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
            {importError && (
              <div className="inline-warn" style={{ marginTop: 8 }}>
                {importError}
              </div>
            )}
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
