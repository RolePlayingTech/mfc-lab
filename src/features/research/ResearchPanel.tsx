import { useEffect, useRef, useState } from 'react';
import { CORPUS_RANGES } from '../../data/catalogs/corpusRanges.ts';
import {
  ANODE_MATERIALS,
  ANODE_SURFACE_TREATMENTS,
  CATALOG_SCHEMA_VERSION,
  CATHODE_MATERIALS,
  getAnodeMaterial,
  getAnodeSurfaceTreatment,
  getCathodeAssemblyPreset,
  getCathodeAssemblyPresetsForTopology,
  getCathodeMaterial,
  getDefaultGdlForTopology,
  getGdl,
  getGdlsForTopology,
  getMembraneMaterial,
  hasGdl,
  MEMBRANE_MATERIALS,
} from '../../data/catalogs/materials.ts';
import { getMicrobe, MICROBE_CATALOG } from '../../data/catalogs/microbes.ts';
import {
  deriveTafelSlopeMvPerDecade,
  type ExperimentParameterOverride,
  type ProvenancedQuantity,
} from '../../data/catalogs/provenance.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import type { ReactorPartId } from '../../scene/types.ts';
import { formatPolarizationCsv } from '../../simulation/analytics.ts';
import {
  Kinetics,
  PHYSICAL_CONSTANTS,
  sheToAgAgClV,
  UnitConversions,
} from '../../simulation/constants.ts';
import {
  buildManifestCatalogProvenance,
  CATHODE_RESEARCH_OVERRIDE_SPECS,
  type CathodeResearchOverridePath,
  computeCathodeO2Transport,
  computeEffectiveElectrolyteConductivitySPerM,
  resolveAnodePorousProperties,
  resolveCanonicalOverridePath,
  resolveElectrodeAreas,
  resolveResearchOverrides,
} from '../../simulation/engine.ts';
import {
  parseImportedManifestConfig,
  serializeSimulationJson,
} from '../../simulation/serialization.ts';
import {
  ANODE_COLLECTOR_GEOMETRIES,
  ANODE_THICKNESS_STATES,
  CURRENT_SCHEMA_VERSION,
  type ExperimentManifest,
  type MatchedMaterialCompareResult,
  type ModelFidelity,
  type SavedRun,
  SUBSTRATE_TYPES,
} from '../../simulation/types.ts';
import type { SimulationController } from '../../worker/useSimulationWorker.ts';
import { PART_EXPLANATIONS } from '../lab/partExplanations.ts';
import { LimitingMechanismPanel } from './LimitingMechanismPanel.tsx';
import {
  MatchedMaterialOverlayCard,
  type MatchedOverlayAxis,
} from './MatchedMaterialOverlayCard.tsx';
import {
  CathodeTafelChart,
  CorpusRangeHint,
  HalfCellPolarizationChart,
  L2PorousAnodeProfileChart,
  LossBreakdownChart,
  PolarizationChart,
  SensitivityTornadoChart,
} from './MiniCharts.tsx';
import { SweepsCompareTab } from './SweepsCompareTab.tsx';
import {
  INITIAL_VALIDATION_SESSION_STATE,
  ValidationCalibrationTab,
  type ValidationSessionState,
} from './ValidationCalibrationTab.tsx';

export type ResearchTabId = 'parameters' | 'analyze' | 'validate' | 'runs';

const EET_MECHANISM_TRANSLATION_KEYS: Partial<
  Record<string, keyof TranslationDictionary['parameters']['eetMechanisms']>
> = {
  'Syntrophic fermenters + Geobacteraceae electrogens + aerobic scavengers': 'syntrophicConsortium',
  'Direct outer-membrane cytochromes / nanowires': 'directCytochromesNanowires',
  'Extracellular electron transfer': 'extracellularElectronTransfer',
  'Flavin-based extracellular electron transfer': 'flavinMediated',
  'Phenazine-mediated extracellular electron transfer': 'phenazineMediated',
  'Direct outer-membrane cytochromes / flavin-assisted nanowires':
    'directCytochromesFlavinNanowires',
  'Light-dependent extracellular electron transfer': 'lightDependent',
};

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

function formatMicrobeNumber(value: number, locale: Locale): string {
  return new Intl.NumberFormat(locale === 'pl' ? 'pl-PL' : 'en-US', {
    maximumFractionDigits: 2,
  }).format(value);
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

function upsertResearchOverride(
  existing: readonly ExperimentParameterOverride[] | undefined,
  path: CathodeResearchOverridePath,
  value: number
): ExperimentParameterOverride[] {
  const spec = CATHODE_RESEARCH_OVERRIDE_SPECS[path];
  const filtered = (existing ?? []).filter(
    (ov) => resolveCanonicalOverridePath(ov.parameterPath) !== path
  );
  return [
    ...filtered,
    {
      parameterPath: path,
      overrideValue: value,
      unit: spec.unit,
      validRange: spec.validRange,
      status: 'illustrative',
      source: 'Experiment-local Research Mode override',
    },
  ];
}

function removeResearchOverride(
  existing: readonly ExperimentParameterOverride[] | undefined,
  path: CathodeResearchOverridePath
): ExperimentParameterOverride[] | undefined {
  const next = (existing ?? []).filter(
    (ov) => resolveCanonicalOverridePath(ov.parameterPath) !== path
  );
  return next.length > 0 ? next : undefined;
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
  const { liveConfig: config, reference, runMatchedMaterialCompare } = sim;
  const {
    snapshot,
    polarization,
    polarizationAnalysis,
    sensitivity,
    limitingDiagnosis,
    sanityChecks,
  } = reference;

  const [importError, setImportError] = useState<string | null>(null);
  const [validationSession, setValidationSession] = useState<ValidationSessionState>(
    INITIAL_VALIDATION_SESSION_STATE
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [refScale, setRefScale] = useState<'SHE' | 'AgAgCl'>('SHE');
  const [compareAxis, setCompareAxis] = useState<MatchedOverlayAxis>('none');
  const [compareMaterialId, setCompareMaterialId] = useState<string>('plain-carbon');
  const [matchedCompareResult, setMatchedCompareResult] =
    useState<MatchedMaterialCompareResult | null>(null);
  const [matchedCompareError, setMatchedCompareError] = useState<string | null>(null);
  const latestCompareReqRef = useRef(0);
  const [lastFiniteResistanceOhm, setLastFiniteResistanceOhm] = useState<number>(() =>
    Number.isFinite(config.externalResistanceOhm) ? config.externalResistanceOhm : 150
  );

  const isL0 = config.fidelity === 'L0';
  const isL2 = config.fidelity === 'L2';
  const isOpenCircuit = !Number.isFinite(config.externalResistanceOhm);
  const isContinuous = config.flowRateM3PerS > 1e-15;
  const isHCell = config.topology === 'dual-chamber-hcell';

  const handleCompareAxisChange = (nextAxis: MatchedOverlayAxis) => {
    setCompareAxis(nextAxis);
    setMatchedCompareError(null);
    if (nextAxis === 'anode') {
      const defaultAlt =
        ANODE_MATERIALS.find((m) => m.id !== config.anodeMaterialId)?.id ??
        ANODE_MATERIALS[0].id;
      setCompareMaterialId(defaultAlt);
    } else if (nextAxis === 'cathode') {
      const preferred = config.cathodeMaterialId === 'plain-carbon' ? 'pt-c' : 'plain-carbon';
      setCompareMaterialId(preferred);
    }
  };

  const handleCompareMaterialChange = (nextId: string) => {
    setMatchedCompareError(null);
    setCompareMaterialId(nextId);
  };

  useEffect(() => {
    if (compareAxis === 'none' || isL0) {
      latestCompareReqRef.current += 1;
      return;
    }
    let cancelled = false;
    const reqId = runMatchedMaterialCompare(
      { kind: compareAxis, compareMaterialId },
      (res) => {
        if (!cancelled && reqId === latestCompareReqRef.current) {
          setMatchedCompareError(null);
          setMatchedCompareResult(res);
        }
      },
      (errMsg) => {
        if (!cancelled && reqId === latestCompareReqRef.current) {
          setMatchedCompareError(errMsg);
        }
      }
    );
    latestCompareReqRef.current = reqId;
    return () => {
      cancelled = true;
      latestCompareReqRef.current += 1;
    };
  }, [compareAxis, compareMaterialId, isL0, reference.generation, runMatchedMaterialCompare]);

  const activeMatchedCompare =
    compareAxis !== 'none' &&
    !isL0 &&
    matchedCompareResult !== null &&
    matchedCompareResult.kind === compareAxis &&
    matchedCompareResult.sideB.materialId === compareMaterialId
      ? matchedCompareResult
      : null;
  const matchedCompareLoading =
    compareAxis !== 'none' &&
    !isL0 &&
    matchedCompareError === null &&
    (activeMatchedCompare === null || activeMatchedCompare.baseGeneration !== reference.generation);
  const effectiveConductivity = computeEffectiveElectrolyteConductivitySPerM(config);
  const nernstSlopeMvPerPh =
    ((Math.LN10 * PHYSICAL_CONSTANTS.GAS_CONSTANT * config.temperatureK) /
      PHYSICAL_CONSTANTS.FARADAY) *
    1000;
  const hcellDeltaPh = isHCell ? config.catholytePh - config.ph : 0;
  const hcellNernstShiftMv = -nernstSlopeMvPerPh * hcellDeltaPh;

  const formatHalfCellPotential = (eSheV: number): string => {
    const val = refScale === 'SHE' ? eSheV : sheToAgAgClV(eSheV, config.temperatureK);
    const sign = val >= 0 ? '+' : '−';
    const unitLabel =
      refScale === 'SHE'
        ? t.research.electrochemistryLedger.scaleShe
        : t.research.electrochemistryLedger.scaleAgAgCl;
    return `${sign}${Math.abs(val).toFixed(3)} ${t.units.volts} ${unitLabel}`;
  };

  const tempC = UnitConversions.kelvinToCelsius(config.temperatureK);
  const roundedKelvin = Math.round(config.temperatureK * 10) / 10;
  const codMgL = UnitConversions.kgPerM3ToMgPerL(config.initialCodKgPerM3);
  const influentCodMgL = UnitConversions.kgPerM3ToMgPerL(config.influentCodKgPerM3);
  const { anodeAreaM2, cathodeAreaM2 } = resolveElectrodeAreas(config);
  const anodeAreaCm2 = anodeAreaM2 * 10000;
  const cathodeAreaCm2 = cathodeAreaM2 * 10000;
  const areaRatioAcToAa = cathodeAreaM2 / Math.max(1e-9, anodeAreaM2);
  const spacingCm = config.electrodeSpacingM * 100;
  const anodeThicknessMm = config.anodeThicknessM * 1000;
  const volumeMl = config.anodeVolumeM3 * 1e6;
  const liquidVolumeMl = snapshot.anodeLiquidWorkingVolumeM3 * 1e6;
  const materialVolumeMl = snapshot.anodeMaterialVolumeM3 * 1e6;
  const effectiveGapMm = snapshot.effectiveSurfaceGapM * 1000;

  const anodeMat = getAnodeMaterial(config.anodeMaterialId);
  const cathodeMat = getCathodeMaterial(config.cathodeMaterialId);
  const anodeDisplay = t.research.materialLabels.anodes[anodeMat.id] ?? {
    name: anodeMat.name,
    description: anodeMat.notes,
    warnings: anodeMat.warnings,
  };
  const cathodeDisplay = t.research.materialLabels.cathodes[cathodeMat.id] ?? {
    name: cathodeMat.name,
    description: cathodeMat.notes,
    warnings: cathodeMat.warnings,
    formulationName: cathodeMat.formulationName,
    supportMaterial: cathodeMat.supportMaterial,
    preparationMethod: cathodeMat.preparationMethod,
  };
  const treatment = getAnodeSurfaceTreatment(config.surfaceTreatmentId);
  const membrane = getMembraneMaterial(config.membraneMaterialId);
  const microbe = getMicrobe(config.microbeId);
  const eetMechanismKey = EET_MECHANISM_TRANSLATION_KEYS[microbe.eetMechanism];
  const eetMechanismLabel = eetMechanismKey
    ? t.parameters.eetMechanisms[eetMechanismKey]
    : microbe.eetMechanism;
  const activeGdl = hasGdl(config.gdlId)
    ? getGdl(config.gdlId)
    : getDefaultGdlForTopology(config.topology);
  const topologyGdls = getGdlsForTopology(config.topology);
  const topologyCathodePresets = getCathodeAssemblyPresetsForTopology(config.topology);
  const o2Transport = computeCathodeO2Transport(config);
  const resolvedOverrides = resolveResearchOverrides(config.researchOverrides);
  const activeOverrideCount = config.researchOverrides?.length ?? 0;
  const porousProps = resolveAnodePorousProperties(config, resolvedOverrides);
  const anodeOverridePaths: readonly CathodeResearchOverridePath[] = [
    'anode.porosity',
    'anode.tortuosity',
    'anode.volumetricAreaM2PerM3',
    'anode.effectiveConductivitySPerM',
    'anode.substrateDiffusivityM2PerS',
  ];
  const anodeOverrideCount = (config.researchOverrides ?? []).filter((ov) =>
    anodeOverridePaths.includes(resolveCanonicalOverridePath(ov.parameterPath) as CathodeResearchOverridePath)
  ).length;

  const refLoading = cathodeMat.referenceLoadingMgPerCm2.value;
  const isCoatedCathode = refLoading !== null && refLoading > 0;
  const activeLoading = isCoatedCathode
    ? Math.max(0, config.catalystLoadingMgPerCm2 ?? refLoading)
    : null;
  const loadingHalf =
    cathodeMat.utilizationHalfLoadingMgPerCm2.value ?? (isCoatedCathode ? refLoading * 0.3 : 1);
  const loadingFactor =
    isCoatedCathode && activeLoading !== null
      ? Kinetics.catalystLoadingUtilizationFactor(activeLoading, refLoading, loadingHalf)
      : null;
  const loadingSliderMax = isCoatedCathode
    ? Math.max(
        refLoading * 4,
        cathodeMat.validLoadingRangeMgPerCm2 ? cathodeMat.validLoadingRangeMgPerCm2[1] * 1.25 : refLoading * 4
      )
    : 2;
  const loadingSliderStep = loadingSliderMax <= 3 ? 0.05 : loadingSliderMax <= 15 ? 0.25 : 1;
  const isLoadingOutOfRange =
    isCoatedCathode &&
    activeLoading !== null &&
    activeLoading > 0 &&
    cathodeMat.validLoadingRangeMgPerCm2 !== null &&
    (activeLoading < cathodeMat.validLoadingRangeMgPerCm2[0] ||
      activeLoading > cathodeMat.validLoadingRangeMgPerCm2[1]);

  const catalogAlphaC = cathodeMat.transferCoefficientAlpha.value ?? 0.5;
  const activeAlphaC = resolvedOverrides.cathodeTransferCoefficientAlpha ?? catalogAlphaC;
  const cathodeDerivedTafelMv = deriveTafelSlopeMvPerDecade(activeAlphaC, config.temperatureK);
  const catalogGdlPorosity = activeGdl.porosity.value ?? 0.6;
  const activeGdlPorosity = resolvedOverrides.gdlPorosity ?? catalogGdlPorosity;
  const catalogGdlSat = activeGdl.defaultWaterSaturation.value ?? 0.12;
  const activeGdlSat = resolvedOverrides.gdlWaterSaturation ?? catalogGdlSat;
  const catalogContactR = config.topology === 'dual-chamber-hcell' ? 12 : 8;
  const activeContactR = resolvedOverrides.cathodeContactResistanceOhm ?? catalogContactR;

  const handleApplyCathodePreset = (presetId: string) => {
    if (!presetId) {
      sim.updateLiveConfig({ cathodeAssemblyPresetId: null });
      return;
    }
    const preset = getCathodeAssemblyPreset(presetId);
    sim.updateLiveConfig({
      cathodeAssemblyPresetId: preset.id,
      cathodeMaterialId: preset.catalystFormulationId,
      catalystLoadingMgPerCm2: preset.catalystLoadingMgPerCm2,
      gdlId: preset.gdlId,
    });
  };

  const handleCathodeMaterialChange = (nextId: string) => {
    const nextCat = getCathodeMaterial(nextId);
    sim.updateLiveConfig({
      cathodeAssemblyPresetId: null,
      cathodeMaterialId: nextId,
      catalystLoadingMgPerCm2: nextCat.referenceLoadingMgPerCm2.value,
    });
  };

  const handleSetOverride = (path: CathodeResearchOverridePath, value: number) => {
    sim.updateLiveConfig({
      researchOverrides: upsertResearchOverride(config.researchOverrides, path, value),
    });
  };

  const handleResetOverride = (path: CathodeResearchOverridePath) => {
    sim.updateLiveConfig({
      researchOverrides: removeResearchOverride(config.researchOverrides, path),
    });
  };

  const handleResetAllOverrides = () => {
    sim.updateLiveConfig({ researchOverrides: undefined });
  };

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
      ...(config.researchOverrides && config.researchOverrides.length > 0
        ? { parameterOverrides: config.researchOverrides }
        : {}),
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
    downloadBlob(
      `mfc-lab-${config.topology}-polarization.csv`,
      formatPolarizationCsv(polarization, config, refScale),
      'text/csv'
    );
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
        {(['parameters', 'analyze', 'validate', 'runs'] as const).map((tab) => (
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
            <h3>{t.research.fidelitySelector}</h3>
            <div
              className="segmented full-width fidelity-toggle"
              role="group"
              aria-label={t.research.fidelitySelector}
              aria-describedby="model-level-description"
            >
              <button
                type="button"
                data-fidelity="L0"
                className={config.fidelity === 'L0' ? 'active' : ''}
                aria-pressed={config.fidelity === 'L0'}
                onClick={() => handleFidelityChange('L0')}
              >
                {t.parameters.fidelityL0Option}
              </button>
              <button
                type="button"
                data-fidelity="L1"
                className={config.fidelity === 'L1' ? 'active' : ''}
                aria-pressed={config.fidelity === 'L1'}
                onClick={() => handleFidelityChange('L1')}
              >
                {t.parameters.fidelityL1Option}
              </button>
              <button
                type="button"
                data-fidelity="L2"
                className={config.fidelity === 'L2' ? 'active' : ''}
                aria-pressed={config.fidelity === 'L2'}
                onClick={() => handleFidelityChange('L2')}
              >
                {t.parameters.fidelityL2Option}
              </button>
            </div>

            <small
              id="model-level-description"
              className="catalog-note"
              aria-live="polite"
            >
              {t.parameters.fidelityDescriptions[config.fidelity]}
            </small>
            <div className="row-between">
              <span className="field-sub-label">{t.parameters.fidelityParameterStatus}</span>
              <span className="pill">{t.research.provenanceTags[config.provenance]}</span>
            </div>

            <h3 style={{ marginTop: 8 }}>{t.research.sections.operating}</h3>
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
                <span>{isHCell ? t.parameters.ph : t.parameters.bulkPh}</span>
                <strong>{config.ph.toFixed(1)}</strong>
              </div>
              <input
                type="range"
                aria-label={isHCell ? t.parameters.ph : t.parameters.bulkPh}
                data-testid="anolyte-ph-slider"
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
              {!isHCell && !isL0 && (
                <small className="catalog-note" data-testid="single-chamber-ph-note">
                  {t.parameters.singleChamberPhNote} (f<sub>bio</sub>=
                  {(snapshot.biologicalPhActivityFactor * 100).toFixed(0)}%)
                </small>
              )}
            </label>

            {isHCell && (
              <div
                className={`slider-field compact-subcontrol ${isL0 ? 'control-disabled' : ''}`}
                data-testid="catholyte-ph-control"
              >
                <div className="slider-header">
                  <span>{t.parameters.catholytePh}</span>
                  <div className="header-right-inline">
                    <strong>{config.catholytePh.toFixed(1)}</strong>
                    <button
                      type="button"
                      className="btn-snap"
                      data-testid="match-ph-btn"
                      disabled={isL0}
                      onClick={() => sim.updateLiveConfig({ catholytePh: config.ph })}
                    >
                      {t.parameters.matchAnolytePh}
                    </button>
                  </div>
                </div>
                <input
                  type="range"
                  aria-label={t.parameters.catholytePh}
                  data-testid="catholyte-ph-slider"
                  min={2.0}
                  max={12.0}
                  step={0.1}
                  disabled={isL0}
                  value={config.catholytePh}
                  onChange={(e) => sim.updateLiveConfig({ catholytePh: Number(e.target.value) })}
                />
                <div className="ph-gradient-row" data-testid="hcell-ph-gradient-readout">
                  <span className="corpus-hint-text">
                    {t.parameters.hcellPhGradientPrefix} (pH<sub>c</sub> − pH<sub>a</sub>):{' '}
                    <strong>
                      {hcellDeltaPh >= 0 ? `+${hcellDeltaPh.toFixed(1)}` : hcellDeltaPh.toFixed(1)}
                    </strong>
                  </span>
                  <span className="prov-chip">
                    ΔE<sub>emf</sub>{' '}
                    {hcellNernstShiftMv >= 0
                      ? `+${hcellNernstShiftMv.toFixed(1)}`
                      : hcellNernstShiftMv.toFixed(1)}{' '}
                    {t.units.millivolts}
                  </span>
                </div>
              </div>
            )}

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

            <div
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
                aria-label={t.parameters.electrolyteConductivity}
                data-testid="conductivity-slider"
                min={0.15}
                max={2.5}
                step={0.05}
                disabled={isL0 || !config.deriveInternalResistance}
                value={config.electrolyteConductivitySPerM}
                onChange={(e) =>
                  sim.updateLiveConfig({ electrolyteConductivitySPerM: Number(e.target.value) })
                }
              />
              <div className="compact-subcontrol">
                <div
                  className="segmented full-width compact-toggle"
                  role="group"
                  aria-label={t.parameters.conductivityBasisLabel}
                  data-testid="conductivity-basis-toggle"
                >
                  <button
                    type="button"
                    disabled={isL0 || !config.deriveInternalResistance}
                    data-basis="reference_25C"
                    className={config.conductivityBasis === 'reference_25C' ? 'active' : ''}
                    aria-pressed={config.conductivityBasis === 'reference_25C'}
                    onClick={() => sim.updateLiveConfig({ conductivityBasis: 'reference_25C' })}
                  >
                    {t.parameters.conductivityBasisRef25}
                  </button>
                  <button
                    type="button"
                    disabled={isL0 || !config.deriveInternalResistance}
                    data-basis="measured_at_operating_T"
                    className={
                      config.conductivityBasis === 'measured_at_operating_T' ? 'active' : ''
                    }
                    aria-pressed={config.conductivityBasis === 'measured_at_operating_T'}
                    onClick={() =>
                      sim.updateLiveConfig({ conductivityBasis: 'measured_at_operating_T' })
                    }
                  >
                    {t.parameters.conductivityBasisOperatingT}
                  </button>
                </div>
                <div className="ph-gradient-row" data-testid="effective-conductivity-readout">
                  <span className="corpus-hint-text">
                    {t.parameters.effectiveConductivityLabel}:{' '}
                    <strong>
                      {effectiveConductivity.toFixed(3)} {t.units.siemensPerM}
                    </strong>{' '}
                    (
                    {config.conductivityBasis === 'reference_25C'
                      ? t.parameters.conductivityArrheniusNote
                      : t.parameters.conductivityDirectNote}
                    )
                  </span>
                  <span
                    className={`prov-status-badge ${
                      config.conductivityBasis === 'reference_25C'
                        ? 'prov-status-literature_range'
                        : 'prov-status-measured'
                    }`}
                  >
                    {config.conductivityBasis === 'reference_25C'
                      ? t.research.provenanceInspector.statuses.literature_range
                      : t.research.provenanceInspector.statuses.measured}
                  </span>
                </div>
              </div>
            </div>
          </section>

          {/* Materials catalog (Messai-io/MESS-Materials CC BY 4.0) */}
          <section className={`card ${isL0 ? 'control-disabled' : ''}`}>
            <h3>{t.research.sections.materials}</h3>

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
              {config.topology === 'air-cathode-mfc' && (
                <small className="catalog-note">{t.parameters.airCathodeSeparatorNote}</small>
              )}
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
                    key: 'oxygenPermeabilityMPerS',
                    label: t.research.provenanceInspector.fields.membranePermeability,
                    quantity: membrane.oxygenPermeabilityMPerS,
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
                    {t.research.materialLabels.anodes[m.id]?.name ?? m.name}
                  </option>
                ))}
              </select>
              <small className="catalog-note">
                {anodeDisplay.description} — <em>{anodeMat.reference}</em>
              </small>
              {anodeDisplay.warnings.length > 0 && (
                <div className="inline-warn">{anodeDisplay.warnings[0]}</div>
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
                data-testid="cathode-catalyst-select"
                disabled={isL0}
                value={config.cathodeMaterialId}
                onChange={(e) => handleCathodeMaterialChange(e.target.value)}
              >
                {CATHODE_MATERIALS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {t.research.materialLabels.cathodes[m.id]?.name ?? m.name}
                  </option>
                ))}
              </select>
              <small className="catalog-note">
                {cathodeDisplay.description} — <em>{cathodeMat.reference}</em>
              </small>
              {cathodeDisplay.warnings.length > 0 && (
                <div className="inline-warn">{cathodeDisplay.warnings[0]}</div>
              )}

              {/* Catalyst Loading control (explicitly disabled/N/A for monolithic bare electrodes) */}
              {isCoatedCathode && activeLoading !== null ? (
                <div className={`slider-field compact-subcontrol ${isL0 ? 'control-disabled' : ''}`}>
                  <div className="slider-header">
                    <span>{t.parameters.catalystLoading}</span>
                    <div className="header-right-inline">
                      <strong>
                        {activeLoading.toFixed(loadingSliderStep < 0.1 ? 2 : 1)} {t.units.mgPerCm2}
                      </strong>
                      {loadingFactor !== null && (
                        <span className="prov-chip" data-testid="loading-factor-chip">
                          f={loadingFactor.toFixed(2)}
                        </span>
                      )}
                      <button
                        type="button"
                        className="btn-snap"
                        disabled={isL0}
                        onClick={() =>
                          sim.updateLiveConfig({
                            cathodeAssemblyPresetId: null,
                            catalystLoadingMgPerCm2: refLoading,
                          })
                        }
                      >
                        {t.parameters.catalystLoadingRefSnap}
                      </button>
                    </div>
                  </div>
                  <input
                    type="range"
                    aria-label={t.parameters.catalystLoading}
                    data-testid="catalyst-loading-slider"
                    min={0}
                    max={loadingSliderMax}
                    step={loadingSliderStep}
                    disabled={isL0}
                    value={activeLoading}
                    onChange={(e) =>
                      sim.updateLiveConfig({
                        cathodeAssemblyPresetId: null,
                        catalystLoadingMgPerCm2: Number(e.target.value),
                      })
                    }
                  />
                  {cathodeMat.validLoadingRangeMgPerCm2 && (
                    <div className="corpus-hint-row">
                      <span className="corpus-hint-text">
                        {t.research.provenanceInspector.fields.catalystLoading}: {refLoading}{' '}
                        {t.units.mgPerCm2} [{cathodeMat.validLoadingRangeMgPerCm2[0]}–
                        {cathodeMat.validLoadingRangeMgPerCm2[1]}]
                      </span>
                      <span
                        className={`prov-status-badge prov-status-${cathodeMat.referenceLoadingMgPerCm2.status}`}
                      >
                        {t.research.provenanceInspector.statuses[cathodeMat.referenceLoadingMgPerCm2.status]}
                      </span>
                    </div>
                  )}
                  {activeLoading <= 0 && (
                    <div className="inline-info" data-testid="loading-bare-recovery-note">
                      {t.parameters.catalystLoadingBareRecovery}
                    </div>
                  )}
                  {isLoadingOutOfRange && (
                    <div className="inline-warn">{t.warnings.catalystLoadingOutOfRange}</div>
                  )}
                </div>
              ) : (
                <div className="inline-info" data-testid="loading-na-note">
                  {t.parameters.catalystLoadingNotApplicable}
                </div>
              )}

              <ProvenanceDrawer
                testId="provenance-drawer-cathode"
                t={t}
                badgeText={t.research.provenanceInspector.chemistryClasses[cathodeMat.chemistryClass]}
                metaItems={[
                  {
                    label: t.research.provenanceInspector.formulationLabel,
                    value: cathodeDisplay.formulationName ?? cathodeMat.formulationName,
                  },
                  {
                    label: t.research.provenanceInspector.supportLabel,
                    value: cathodeDisplay.supportMaterial ?? cathodeMat.supportMaterial,
                  },
                  {
                    label: t.research.provenanceInspector.preparationLabel,
                    value: cathodeDisplay.preparationMethod ?? cathodeMat.preparationMethod,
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
                  ...(loadingFactor !== null
                    ? [
                        {
                          label: t.research.provenanceInspector.utilizationFactorLabel,
                          value: `f_load = ${loadingFactor.toFixed(3)}`,
                        },
                      ]
                    : []),
                  {
                    label: t.research.provenanceInspector.defaultGdlLabel,
                    value: `${activeGdl.name} — ${t.research.provenanceInspector.gdlMetadataTag}`,
                  },
                ]}
                rows={[
                  {
                    key: 'referenceLoadingMgPerCm2',
                    label: t.research.provenanceInspector.fields.catalystLoading,
                    quantity: cathodeMat.referenceLoadingMgPerCm2,
                  },
                  {
                    key: 'utilizationHalfLoadingMgPerCm2',
                    label: t.research.provenanceInspector.fields.utilizationHalfLoading,
                    quantity: cathodeMat.utilizationHalfLoadingMgPerCm2,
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
                    extraNote: `${t.research.provenanceInspector.tafelImpliedNotePrefix}: ${cathodeDerivedTafelMv.toFixed(1)} ${t.units.mvPerDec}`,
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
                    key: 'reportedPeakPowerContextMWPerM2',
                    label: t.research.provenanceInspector.fields.contextPeakPower,
                    quantity: cathodeMat.reportedPeakPowerContextMWPerM2,
                  },
                ]}
                footerSource={cathodeMat.reference}
                footerLicense={`${cathodeMat.license} (Materials Project: Jain et al. 2013)`}
              />
            </div>

            {/* Catalogue-first Cathode Assembly Preset */}
            <div className="select-field">
              <label htmlFor="select-cathode-preset">{t.parameters.cathodeAssemblyPreset}</label>
              <select
                id="select-cathode-preset"
                data-testid="cathode-preset-select"
                disabled={isL0}
                value={config.cathodeAssemblyPresetId ?? ''}
                onChange={(e) => handleApplyCathodePreset(e.target.value)}
              >
                <option value="">{t.parameters.cathodeCustomPreset}</option>
                {topologyCathodePresets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Gas Diffusion Layer (GDL) Selector + Two-Film O2 Transport Provenance Drawer */}
            <div className="select-field">
              <label htmlFor="select-gdl">{t.parameters.gdlSelector}</label>
              <select
                id="select-gdl"
                data-testid="gdl-select"
                disabled={isL0 || config.topology === 'dual-chamber-hcell'}
                value={activeGdl.id}
                onChange={(e) =>
                  sim.updateLiveConfig({
                    cathodeAssemblyPresetId: null,
                    gdlId: e.target.value,
                  })
                }
              >
                {topologyGdls.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
              <small className="catalog-note">
                {config.topology === 'dual-chamber-hcell'
                  ? t.parameters.gdlSubmergedNote
                  : `${activeGdl.notes} — j_lim,O2 = ${o2Transport.jLimO2Apm2.toFixed(2)} ${t.units.amperesPerM2}`}
              </small>
              {activeGdlSat >= 0.7 && config.topology === 'air-cathode-mfc' && !isL0 && (
                <div className="inline-warn">{t.warnings.gdlFloodingRisk}</div>
              )}
              <ProvenanceDrawer
                testId="provenance-drawer-gdl"
                t={t}
                badgeText={
                  config.topology === 'air-cathode-mfc'
                    ? `${activeGdl.ptfeDiffusionLayers} DL`
                    : t.parameters.gdlSubmergedBadge
                }
                metaItems={[
                  {
                    label: t.research.provenanceInspector.gdlArchitectureLabel,
                    value: activeGdl.architecture,
                  },
                  {
                    label: t.research.provenanceInspector.gdlLayersLabel,
                    value: String(activeGdl.ptfeDiffusionLayers),
                  },
                  {
                    label: t.research.provenanceInspector.gdlDerivedJLimLabel,
                    value: `${o2Transport.jLimO2Apm2.toFixed(2)} ${t.units.amperesPerM2}`,
                  },
                  {
                    label: t.research.provenanceInspector.gdlDerivedKCrossLabel,
                    value: `${o2Transport.kCrossoverMPerS.toExponential(2)} m/s`,
                  },
                ]}
                rows={[
                  {
                    key: 'thicknessM',
                    label: t.research.provenanceInspector.fields.gdlThickness,
                    quantity: activeGdl.thicknessM,
                  },
                  {
                    key: 'porosity',
                    label: t.research.provenanceInspector.fields.porosity,
                    quantity: activeGdl.porosity,
                  },
                  {
                    key: 'tortuosity',
                    label: t.research.provenanceInspector.fields.gdlTortuosity,
                    quantity: activeGdl.tortuosity,
                  },
                  {
                    key: 'defaultWaterSaturation',
                    label: t.research.provenanceInspector.fields.gdlSaturation,
                    quantity: activeGdl.defaultWaterSaturation,
                  },
                  {
                    key: 'catalystLiquidFilmM',
                    label: t.research.provenanceInspector.fields.gdlLiquidFilm,
                    quantity: activeGdl.catalystLiquidFilmM,
                  },
                  {
                    key: 'measuredOxygenTransferCoeffMPerS',
                    label: t.research.provenanceInspector.fields.gdlTransferCoeff,
                    quantity: activeGdl.measuredOxygenTransferCoeffMPerS,
                  },
                  {
                    key: 'contactAsrOhmM2',
                    label: t.research.provenanceInspector.fields.gdlContactAsr,
                    quantity: activeGdl.contactAsrOhmM2,
                  },
                ]}
                footerSource={activeGdl.reference}
                footerLicense={activeGdl.license}
              />
            </div>

            {/* Air-side O2 & Humidity boundary conditions (Air-Cathode) */}
            {config.topology === 'air-cathode-mfc' && (
              <div className="air-boundary-group">
                <div className={`slider-field ${isL0 ? 'control-disabled' : ''}`}>
                  <div className="slider-header">
                    <span>{t.parameters.airSideOxygen}</span>
                    <div className="header-right-inline">
                      <strong>
                        {(config.airSideOxygenMoleFraction * 100).toFixed(1)} {t.units.percent}
                      </strong>
                      <button
                        type="button"
                        className="btn-snap"
                        disabled={isL0}
                        onClick={() => sim.updateLiveConfig({ airSideOxygenMoleFraction: 0.2095 })}
                      >
                        {t.parameters.airSideOxygenAmbientSnap}
                      </button>
                    </div>
                  </div>
                  <input
                    type="range"
                    aria-label={t.parameters.airSideOxygen}
                    data-testid="air-o2-slider"
                    min={0.05}
                    max={1.0}
                    step={0.01}
                    disabled={isL0}
                    value={config.airSideOxygenMoleFraction}
                    onChange={(e) =>
                      sim.updateLiveConfig({ airSideOxygenMoleFraction: Number(e.target.value) })
                    }
                  />
                </div>

                <label className={`slider-field ${isL0 ? 'control-disabled' : ''}`}>
                  <div className="slider-header">
                    <span>{t.parameters.airSideHumidity}</span>
                    <strong>
                      {(config.airSideRelativeHumidity * 100).toFixed(0)} {t.units.percent}
                    </strong>
                  </div>
                  <input
                    type="range"
                    aria-label={t.parameters.airSideHumidity}
                    data-testid="air-rh-slider"
                    min={0}
                    max={1}
                    step={0.05}
                    disabled={isL0}
                    value={config.airSideRelativeHumidity}
                    onChange={(e) =>
                      sim.updateLiveConfig({ airSideRelativeHumidity: Number(e.target.value) })
                    }
                  />
                </label>
              </div>
            )}

            {/* Collapsible Advanced Cathode Research Overrides (experiment-local, never mutates catalog) */}
            <details
              className={`provenance-drawer overrides-drawer ${isL0 ? 'control-disabled' : ''}`}
              data-testid="cathode-overrides-drawer"
            >
              <summary className="provenance-summary">
                <span className="provenance-summary-title">
                  {t.parameters.cathodeResearchOverrides}
                </span>
                <span className="provenance-summary-badges">
                  <span
                    className={`prov-chip ${activeOverrideCount > 0 ? 'prov-chip-override-active' : ''}`}
                  >
                    {activeOverrideCount > 0
                      ? `${activeOverrideCount} ${t.parameters.overridesActiveBadge}`
                      : t.parameters.overridesNoneBadge}
                  </span>
                </span>
              </summary>
              <div className="provenance-body">
                <div className="overrides-toolbar">
                  <small className="catalog-note">{t.parameters.overridesDisclaimer}</small>
                  <button
                    type="button"
                    className="btn-snap"
                    data-testid="reset-overrides-btn"
                    disabled={isL0 || activeOverrideCount === 0}
                    onClick={handleResetAllOverrides}
                  >
                    {t.parameters.overridesResetAll}
                  </button>
                </div>

                {/* Override 1: Cathodic transfer coeff alpha_c */}
                <div className="override-row">
                  <div className="override-row-head">
                    <span className="prov-prop-name">{t.parameters.overrideAlphaC}</span>
                    <div className="header-right-inline">
                      {resolvedOverrides.cathodeTransferCoefficientAlpha !== undefined && (
                        <>
                          <span className="prov-status-badge prov-status-fitted">
                            {t.parameters.overrideUserBadge}
                          </span>
                          <button
                            type="button"
                            className="btn-snap"
                            disabled={isL0}
                            onClick={() => handleResetOverride('cathode.transferCoefficientAlpha')}
                          >
                            {t.parameters.overridesResetOne}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="slider-header">
                    <span className="muted">
                      {t.parameters.overrideCatalogRefPrefix}: {catalogAlphaC.toFixed(2)} [0.15–0.85]
                    </span>
                    <strong>
                      {activeAlphaC.toFixed(2)} ({cathodeDerivedTafelMv.toFixed(1)} {t.units.mvPerDec})
                    </strong>
                  </div>
                  <input
                    type="range"
                    aria-label={t.parameters.overrideAlphaC}
                    data-testid="override-alpha-c-slider"
                    min={0.15}
                    max={0.85}
                    step={0.01}
                    disabled={isL0}
                    value={activeAlphaC}
                    onChange={(e) =>
                      handleSetOverride('cathode.transferCoefficientAlpha', Number(e.target.value))
                    }
                  />
                </div>

                {/* Override 2 & 3: GDL Porosity & Water Saturation (Air-Cathode only) */}
                {config.topology === 'air-cathode-mfc' && (
                  <>
                    <div className="override-row">
                      <div className="override-row-head">
                        <span className="prov-prop-name">{t.parameters.overrideGdlPorosity}</span>
                        <div className="header-right-inline">
                          {resolvedOverrides.gdlPorosity !== undefined && (
                            <>
                              <span className="prov-status-badge prov-status-fitted">
                                {t.parameters.overrideUserBadge}
                              </span>
                              <button
                                type="button"
                                className="btn-snap"
                                disabled={isL0}
                                onClick={() => handleResetOverride('gdl.porosity')}
                              >
                                {t.parameters.overridesResetOne}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="slider-header">
                        <span className="muted">
                          {t.parameters.overrideCatalogRefPrefix}: {catalogGdlPorosity.toFixed(2)} [0.10–0.95]
                        </span>
                        <strong>{activeGdlPorosity.toFixed(2)} [-]</strong>
                      </div>
                      <input
                        type="range"
                        aria-label={t.parameters.overrideGdlPorosity}
                        data-testid="override-gdl-porosity-slider"
                        min={0.1}
                        max={0.95}
                        step={0.02}
                        disabled={isL0}
                        value={activeGdlPorosity}
                        onChange={(e) =>
                          handleSetOverride('gdl.porosity', Number(e.target.value))
                        }
                      />
                    </div>

                    <div className="override-row">
                      <div className="override-row-head">
                        <span className="prov-prop-name">{t.parameters.overrideGdlSaturation}</span>
                        <div className="header-right-inline">
                          <button
                            type="button"
                            className="btn-snap"
                            data-testid="override-flood-btn"
                            disabled={isL0}
                            onClick={() => handleSetOverride('gdl.waterSaturation', 0.85)}
                          >
                            {t.parameters.overrideFloodPreset}
                          </button>
                          {resolvedOverrides.gdlWaterSaturation !== undefined && (
                            <>
                              <span className="prov-status-badge prov-status-fitted">
                                {t.parameters.overrideUserBadge}
                              </span>
                              <button
                                type="button"
                                className="btn-snap"
                                disabled={isL0}
                                onClick={() => handleResetOverride('gdl.waterSaturation')}
                              >
                                {t.parameters.overridesResetOne}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="slider-header">
                        <span className="muted">
                          {t.parameters.overrideCatalogRefPrefix}: {catalogGdlSat.toFixed(2)} [0.00–0.95]
                        </span>
                        <strong>
                          {activeGdlSat.toFixed(2)} (j<sub>lim</sub>={o2Transport.jLimO2Apm2.toFixed(2)}{' '}
                          {t.units.amperesPerM2})
                        </strong>
                      </div>
                      <input
                        type="range"
                        aria-label={t.parameters.overrideGdlSaturation}
                        data-testid="override-gdl-saturation-slider"
                        min={0}
                        max={0.95}
                        step={0.05}
                        disabled={isL0}
                        value={activeGdlSat}
                        onChange={(e) =>
                          handleSetOverride('gdl.waterSaturation', Number(e.target.value))
                        }
                      />
                    </div>
                  </>
                )}

                {/* Override 4: Cathode & collector contact resistance */}
                <div className="override-row">
                  <div className="override-row-head">
                    <span className="prov-prop-name">{t.parameters.overrideCathodeContactR}</span>
                    <div className="header-right-inline">
                      {resolvedOverrides.cathodeContactResistanceOhm !== undefined && (
                        <>
                          <span className="prov-status-badge prov-status-fitted">
                            {t.parameters.overrideUserBadge}
                          </span>
                          <button
                            type="button"
                            className="btn-snap"
                            disabled={isL0}
                            onClick={() => handleResetOverride('cathode.contactResistanceOhm')}
                          >
                            {t.parameters.overridesResetOne}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="slider-header">
                    <span className="muted">
                      {t.parameters.overrideCatalogRefPrefix}: {catalogContactR} {t.units.ohms} [0–100{' '}
                      {t.units.ohms}]
                    </span>
                    <strong>
                      {activeContactR.toFixed(0)} {t.units.ohms}
                    </strong>
                  </div>
                  <input
                    type="range"
                    aria-label={t.parameters.overrideCathodeContactR}
                    data-testid="override-contact-r-slider"
                    min={0}
                    max={200}
                    step={1}
                    disabled={isL0}
                    value={activeContactR}
                    onChange={(e) =>
                      handleSetOverride('cathode.contactResistanceOhm', Number(e.target.value))
                    }
                  />
                </div>
              </div>
            </details>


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
                    {m.scientificName} (
                    {t.parameters.electrogenStrengths[
                      m.electrogenStrength as keyof typeof t.parameters.electrogenStrengths
                    ] ?? m.electrogenStrength}
                    )
                  </option>
                ))}
              </select>
              <div className="microbe-traits-row" data-testid="microbe-traits-row">
                <span className="prov-chip">
                  {t.parameters.cultureTypeLabel}:{' '}
                  {t.research.provenanceInspector.inoculumTypes[microbe.inoculumType]}
                </span>
                <span className="prov-chip">
                  {t.parameters.oxygenToleranceLabel}:{' '}
                  {t.parameters.oxygenTolerances[microbe.oxygenTolerance]}
                </span>
              </div>

              <div className="substrate-field">
                <span className="field-sub-label">{t.parameters.substrateType}</span>
                <div
                  className="segmented substrate-grid"
                  role="group"
                  aria-label={t.parameters.substrateType}
                  data-testid="substrate-selector"
                >
                  {SUBSTRATE_TYPES.map((sub) => (
                    <button
                      key={sub}
                      type="button"
                      disabled={isL0}
                      data-substrate={sub}
                      className={config.substrateType === sub ? 'active' : ''}
                      aria-pressed={config.substrateType === sub}
                      onClick={() => sim.updateLiveConfig({ substrateType: sub })}
                    >
                      {t.parameters.substrates[sub]}
                    </button>
                  ))}
                </div>
                {(() => {
                  const subCompat = microbe.substrateCompatibility[config.substrateType] ?? 0;
                  const compatPct = Math.round(subCompat * 100);
                  const compatTier =
                    subCompat <= 0.05 ? 'incompatible' : subCompat < 0.45 ? 'low' : 'ok';
                  const compatLabel =
                    compatTier === 'incompatible'
                      ? t.parameters.substrateIncompatibleShort
                      : compatTier === 'low'
                        ? t.parameters.substrateLowCompatShort
                        : t.parameters.substrateCompatibleShort;
                  return (
                    <>
                      <div
                        className="substrate-compat-row"
                        data-testid="substrate-compatibility-readout"
                      >
                        <span className="corpus-hint-text">
                          {t.parameters.substrateCompatibilityLabel}:{' '}
                          <strong>{compatPct}%</strong>
                        </span>
                        <span className={`compat-pill compat-pill-${compatTier}`}>
                          {compatLabel}
                        </span>
                      </div>
                      {!isL0 && compatTier === 'incompatible' && (
                        <div
                          className="inline-warn"
                          role="alert"
                          data-testid="substrate-incompatibility-warning"
                        >
                          {t.warnings.substrateMicrobeIncompatible}
                        </div>
                      )}
                      {!isL0 && compatTier === 'low' && (
                        <div
                          className="inline-warn"
                          role="note"
                          data-testid="substrate-low-compat-warning"
                        >
                          {t.warnings.substrateMicrobeLowCompatibility}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>

              <small className="catalog-note">
                {t.parameters.mechanismLabel}: {eetMechanismLabel} · {t.parameters.temperatureLabel}:{' '}
                {formatMicrobeNumber(microbe.tempMinC, locale)}–
                {formatMicrobeNumber(microbe.tempMaxC, locale)} °C ({t.parameters.optimumLabel}:{' '}
                {formatMicrobeNumber(microbe.tempOptC, locale)} °C) · {t.parameters.phLabel}:{' '}
                {formatMicrobeNumber(microbe.phMin, locale)}–
                {formatMicrobeNumber(microbe.phMax, locale)} ({t.parameters.optimumLabel}:{' '}
                {formatMicrobeNumber(microbe.phOpt, locale)})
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
                    label: t.research.provenanceInspector.oxygenToleranceLabel,
                    value: t.parameters.oxygenTolerances[microbe.oxygenTolerance],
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
                    key: 'substrateCompatibility',
                    label: `${t.research.provenanceInspector.fields.substrateCompat} (${t.parameters.substrates[config.substrateType]})`,
                    quantity: microbe.substrateCompatibilityProvenance[config.substrateType],
                  },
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
                    key: 'attachmentVelocityMPerS',
                    label: t.research.provenanceInspector.fields.attachmentVelocity,
                    quantity: microbe.attachmentVelocityMPerS,
                  },
                  {
                    key: 'detachmentCoeffPerM2S',
                    label: t.research.provenanceInspector.fields.detachmentCoeff,
                    quantity: microbe.detachmentCoeffPerM2S,
                  },
                  {
                    key: 'acclimationLagS',
                    label: t.research.provenanceInspector.fields.acclimationLag,
                    quantity: microbe.acclimationLagS,
                  },
                  {
                    key: 'competingNonEetRatePerS',
                    label: t.research.provenanceInspector.fields.competingNonEet,
                    quantity: microbe.competingNonEetRatePerS,
                  },
                  {
                    key: 'aerobicHeterotrophFraction',
                    label: t.research.provenanceInspector.fields.aerobicFraction,
                    quantity: microbe.aerobicHeterotrophFraction,
                  },
                  {
                    key: 'oxygenInhibitionKiMolPerM3',
                    label: t.research.provenanceInspector.fields.oxygenInhibitionKi,
                    quantity: microbe.oxygenInhibitionKiMolPerM3,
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
                <span>{t.parameters.anodeArea}</span>
                <strong>
                  {anodeAreaCm2.toFixed(0)} {t.units.squareCm}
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
                onChange={(e) => sim.updateLiveConfig({ anodeAreaM2: Number(e.target.value) / 10000 })}
              />
              <CorpusRangeHint
                range={CORPUS_RANGES.electrodeAreaCm2}
                snapLabel={t.parameters.snapMedian}
                onSnapMedian={() =>
                  sim.updateLiveConfig({ anodeAreaM2: CORPUS_RANGES.electrodeAreaCm2.p50 / 10000 })
                }
              />
            </label>

            <div className={`slider-field ${isL0 ? 'control-disabled' : ''}`}>
              <div className="slider-header">
                <span>{t.parameters.cathodeArea}</span>
                <div className="header-right-inline">
                  <strong>
                    {cathodeAreaCm2.toFixed(0)} {t.units.squareCm}
                  </strong>
                  <span className="prov-chip" data-testid="area-ratio-chip">
                    A<sub>c</sub>/A<sub>a</sub>={areaRatioAcToAa.toFixed(2)}
                  </span>
                  <button
                    type="button"
                    className="btn-snap"
                    data-testid="match-areas-btn"
                    disabled={isL0}
                    onClick={() => sim.updateLiveConfig({ cathodeAreaM2: anodeAreaM2 })}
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
                onChange={(e) => sim.updateLiveConfig({ cathodeAreaM2: Number(e.target.value) / 10000 })}
              />
            </div>

            {/* Independent Porous Anode Geometry (Stage 4A/4B) */}
            <div className={`slider-field ${isL0 ? 'control-disabled' : ''}`}>
              <div className="slider-header">
                <span>{t.parameters.anodeThickness}</span>
                <strong>
                  {anodeThicknessMm.toFixed(1)} {t.units.millimeters}
                </strong>
              </div>
              <input
                type="range"
                aria-label={t.parameters.anodeThickness}
                data-testid="anode-thickness-slider"
                min={0.2}
                max={30.0}
                step={0.2}
                disabled={isL0}
                value={anodeThicknessMm}
                onChange={(e) =>
                  sim.updateLiveConfig({ anodeThicknessM: Number(e.target.value) / 1000 })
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
                  onClick={() =>
                    sim.updateLiveConfig({ gapConvention: 'hold_surface_gap_constant' })
                  }
                >
                  {t.parameters.gapKeepConstant}
                </button>
                <button
                  type="button"
                  disabled={isL0}
                  data-gap-convention="fixed_chamber_depth"
                  className={config.gapConvention === 'fixed_chamber_depth' ? 'active' : ''}
                  aria-pressed={config.gapConvention === 'fixed_chamber_depth'}
                  onClick={() => sim.updateLiveConfig({ gapConvention: 'fixed_chamber_depth' })}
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
                  onClick={() => sim.updateLiveConfig({ anodeActiveFaces: 1 })}
                >
                  {t.parameters.anodeActiveFaceOne}
                </button>
                <button
                  type="button"
                  disabled={isL0}
                  className={config.anodeActiveFaces === 2 ? 'active' : ''}
                  aria-pressed={config.anodeActiveFaces === 2}
                  onClick={() => sim.updateLiveConfig({ anodeActiveFaces: 2 })}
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
                    onClick={() => sim.updateLiveConfig({ anodeCollectorGeometry: geom })}
                  >
                    {t.parameters.anodeCollectors[geom]}
                  </button>
                ))}
              </div>
            </div>

            <div className={`porous-control-block ${isL0 ? 'control-disabled' : ''}`}>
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
                    disabled={isL0}
                    className={config.anodeThicknessState === st ? 'active' : ''}
                    aria-pressed={config.anodeThicknessState === st}
                    onClick={() => sim.updateLiveConfig({ anodeThicknessState: st })}
                  >
                    {t.parameters.anodeThicknessStates[st]}
                  </button>
                ))}
              </div>
            </div>

            <div className="porous-meta-strip" data-testid="porous-volume-readout">
              <span>
                {t.parameters.liquidVolumeShort}: <strong>{liquidVolumeMl.toFixed(1)}</strong>{' '}
                {t.units.milliliters}
              </span>
              <span>
                {t.parameters.materialVolumeShort}: <strong>{materialVolumeMl.toFixed(2)}</strong>{' '}
                {t.units.milliliters}
              </span>
              <span>
                {t.parameters.effectiveGapShort}: <strong>{effectiveGapMm.toFixed(1)}</strong>{' '}
                {t.units.millimeters}
              </span>
            </div>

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
                      <strong>{porousProps.porosity.toFixed(2)}</strong>
                      {resolvedOverrides.anodePorosity !== undefined && (
                        <button
                          type="button"
                          className="btn-snap"
                          disabled={isL0}
                          onClick={() => handleResetOverride('anode.porosity')}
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
                    onChange={(e) => handleSetOverride('anode.porosity', Number(e.target.value))}
                  />
                </div>

                {/* Anode pore tortuosity */}
                <div className="slider-field compact-subcontrol">
                  <div className="slider-header">
                    <span>{t.parameters.overrideAnodeTortuosity}</span>
                    <div className="header-right-inline">
                      <strong>{porousProps.tortuosity.toFixed(2)}</strong>
                      {resolvedOverrides.anodeTortuosity !== undefined && (
                        <button
                          type="button"
                          className="btn-snap"
                          disabled={isL0}
                          onClick={() => handleResetOverride('anode.tortuosity')}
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
                    onChange={(e) => handleSetOverride('anode.tortuosity', Number(e.target.value))}
                  />
                </div>

                {/* Anode volumetric surface area */}
                <div className="slider-field compact-subcontrol">
                  <div className="slider-header">
                    <span>{t.parameters.overrideAnodeVolArea}</span>
                    <div className="header-right-inline">
                      <strong>
                        {Math.round(porousProps.volumetricAreaM2PerM3)} {t.units.perMeter}
                      </strong>
                      {resolvedOverrides.anodeVolumetricAreaM2PerM3 !== undefined && (
                        <button
                          type="button"
                          className="btn-snap"
                          disabled={isL0}
                          onClick={() => handleResetOverride('anode.volumetricAreaM2PerM3')}
                        >
                          {t.parameters.overridesResetOne}
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type="range"
                    aria-label={t.parameters.overrideAnodeVolArea}
                    data-testid="override-anode-vol-area"
                    min={500}
                    max={30000}
                    step={500}
                    disabled={isL0}
                    value={Math.min(30000, Math.max(500, porousProps.volumetricAreaM2PerM3))}
                    onChange={(e) =>
                      handleSetOverride('anode.volumetricAreaM2PerM3', Number(e.target.value))
                    }
                  />
                </div>

                {/* Effective solid conductivity */}
                <div className="slider-field compact-subcontrol">
                  <div className="slider-header">
                    <span>{t.parameters.overrideAnodeConductivity}</span>
                    <div className="header-right-inline">
                      <strong>
                        {porousProps.effectiveConductivitySPerM.toFixed(2)} {t.units.siemensPerM}
                      </strong>
                      {resolvedOverrides.anodeEffectiveConductivitySPerM !== undefined && (
                        <button
                          type="button"
                          className="btn-snap"
                          disabled={isL0}
                          onClick={() => handleResetOverride('anode.effectiveConductivitySPerM')}
                        >
                          {t.parameters.overridesResetOne}
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type="range"
                    aria-label={t.parameters.overrideAnodeConductivity}
                    data-testid="override-anode-conductivity"
                    min={0.1}
                    max={250}
                    step={0.1}
                    disabled={isL0}
                    value={Math.min(250, Math.max(0.1, porousProps.effectiveConductivitySPerM))}
                    onChange={(e) =>
                      handleSetOverride('anode.effectiveConductivitySPerM', Number(e.target.value))
                    }
                  />
                </div>

                {/* Substrate diffusivity */}
                <div className="slider-field compact-subcontrol">
                  <div className="slider-header">
                    <span>{t.parameters.overrideAnodeDiffusivity}</span>
                    <div className="header-right-inline">
                      <strong>
                        {(porousProps.substrateDiffusivityM2PerS * 1e9).toFixed(2)} ×10⁻⁹ m²/s
                      </strong>
                      {resolvedOverrides.anodeSubstrateDiffusivityM2PerS !== undefined && (
                        <button
                          type="button"
                          className="btn-snap"
                          disabled={isL0}
                          onClick={() => handleResetOverride('anode.substrateDiffusivityM2PerS')}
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
                    value={Math.min(3.0, Math.max(0.05, porousProps.substrateDiffusivityM2PerS * 1e9))}
                    onChange={(e) =>
                      handleSetOverride(
                        'anode.substrateDiffusivityM2PerS',
                        Number(e.target.value) * 1e-9
                      )
                    }
                  />
                </div>
              </div>
            </details>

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

          <LimitingMechanismPanel diagnosis={limitingDiagnosis} t={t} />

          <section className="card" data-testid="l2-profile-card">
            <h3>{t.research.diagnostics.l2Profile.title}</h3>
            <L2PorousAnodeProfileChart profile={snapshot.l2Profile} t={t} />
          </section>

          <MatchedMaterialOverlayCard
            config={config}
            axis={compareAxis}
            compareMaterialId={compareMaterialId}
            result={activeMatchedCompare}
            loading={matchedCompareLoading}
            error={matchedCompareError}
            onAxisChange={handleCompareAxisChange}
            onCompareMaterialChange={handleCompareMaterialChange}
            t={t}
          />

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
              comparePoints={activeMatchedCompare?.sideB.polarization}
              compareLabel={activeMatchedCompare?.sideB.materialName}
              comparePeakPowerPoint={
                activeMatchedCompare
                  ? {
                      currentDensityApm2:
                        activeMatchedCompare.sideB.polarizationAnalysis.peakPowerPoint
                          .currentDensityApm2,
                      voltageV:
                        activeMatchedCompare.sideB.polarizationAnalysis.peakPowerPoint.voltageV,
                      powerDensityWpm2:
                        activeMatchedCompare.sideB.polarizationAnalysis.peakPowerPoint
                          .powerDensityWpm2,
                      externalResistanceOhm:
                        activeMatchedCompare.sideB.polarizationAnalysis.optimalResistanceOhm,
                    }
                  : undefined
              }
              voltageLabel={t.metrics.voltage}
              powerLabel={t.metrics.powerDensity}
              operatingPoint={{
                currentDensityApm2: polarizationAnalysis.fixedLoadPoint.currentDensityApm2,
                voltageV: polarizationAnalysis.fixedLoadPoint.voltageV,
                powerDensityWpm2: polarizationAnalysis.fixedLoadPoint.powerDensityWpm2,
                externalResistanceOhm: config.externalResistanceOhm,
              }}
              peakPowerPoint={{
                currentDensityApm2: polarizationAnalysis.peakPowerPoint.currentDensityApm2,
                voltageV: polarizationAnalysis.peakPowerPoint.voltageV,
                powerDensityWpm2: polarizationAnalysis.peakPowerPoint.powerDensityWpm2,
                externalResistanceOhm: polarizationAnalysis.optimalResistanceOhm,
              }}
              anodeAreaCm2={anodeAreaCm2}
              cathodeAreaCm2={cathodeAreaCm2}
              frozenStateCaption
              t={t}
            />
          </section>

          <section className="card" data-testid="half-cell-polarization-card">
            <div className="row-between">
              <h3>{t.research.diagnostics.halfCellChartTitle}</h3>
              {!isL0 && (
                <div
                  className="segmented compact-ref-toggle"
                  role="group"
                  aria-label={t.research.electrochemistryLedger.referenceScaleLabel}
                  data-testid="half-cell-ref-scale-toggle"
                >
                  <button
                    type="button"
                    className={refScale === 'SHE' ? 'active' : ''}
                    aria-pressed={refScale === 'SHE'}
                    onClick={() => setRefScale('SHE')}
                  >
                    SHE
                  </button>
                  <button
                    type="button"
                    className={refScale === 'AgAgCl' ? 'active' : ''}
                    aria-pressed={refScale === 'AgAgCl'}
                    onClick={() => setRefScale('AgAgCl')}
                  >
                    Ag/AgCl
                  </button>
                </div>
              )}
            </div>
            <HalfCellPolarizationChart
              points={polarization}
              comparePoints={activeMatchedCompare?.sideB.polarization}
              compareLabel={activeMatchedCompare?.sideB.materialName}
              operatingPoint={polarizationAnalysis.fixedLoadPoint}
              peakPowerPoint={polarizationAnalysis.peakPowerPoint}
              refScale={refScale}
              temperatureK={config.temperatureK}
              isL0={isL0}
              anodeAreaCm2={anodeAreaCm2}
              cathodeAreaCm2={cathodeAreaCm2}
              t={t}
            />
          </section>

          <section className="card" data-testid="cathode-tafel-card">
            <h3>{t.research.diagnostics.tafelChartTitle}</h3>
            <CathodeTafelChart
              tafel={polarizationAnalysis.cathodeTafel}
              compareTafel={
                activeMatchedCompare?.kind === 'cathode'
                  ? activeMatchedCompare.sideB.polarizationAnalysis.cathodeTafel
                  : undefined
              }
              compareLabel={
                activeMatchedCompare?.kind === 'cathode'
                  ? activeMatchedCompare.sideB.materialName
                  : undefined
              }
              t={t}
            />
          </section>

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

          <section className="card" data-testid="electrochemistry-ph-t-ledger">
            <div className="row-between">
              <h3>{t.research.electrochemistryLedger.title}</h3>
              {!isL0 && (
                <div
                  className="segmented compact-ref-toggle"
                  role="group"
                  aria-label={t.research.electrochemistryLedger.referenceScaleLabel}
                  data-testid="reference-electrode-toggle"
                >
                  <button
                    type="button"
                    className={refScale === 'SHE' ? 'active' : ''}
                    aria-pressed={refScale === 'SHE'}
                    onClick={() => setRefScale('SHE')}
                  >
                    SHE
                  </button>
                  <button
                    type="button"
                    className={refScale === 'AgAgCl' ? 'active' : ''}
                    aria-pressed={refScale === 'AgAgCl'}
                    onClick={() => setRefScale('AgAgCl')}
                  >
                    Ag/AgCl
                  </button>
                </div>
              )}
            </div>

            {isL0 ? (
              <p className="catalog-note" style={{ margin: 0 }}>
                {t.research.electrochemistryLedger.l0InactiveNote}
              </p>
            ) : (
              <>
                <div className="metrics-table">
                  <div>
                    <span>{t.metrics.anodeEqPotential}</span>
                    <strong data-testid="ledger-e-an-eq">
                      {formatHalfCellPotential(snapshot.anodeEquilibriumPotentialSheV)}
                    </strong>
                  </div>
                  <div>
                    <span>{t.metrics.cathodeEqPotential}</span>
                    <strong data-testid="ledger-e-cat-eq">
                      {formatHalfCellPotential(snapshot.cathodeEquilibriumPotentialSheV)}
                    </strong>
                  </div>
                  <div>
                    <span>{t.metrics.thermodynamicEmf}</span>
                    <strong data-testid="ledger-e-emf">
                      {snapshot.outputs.reversibleVoltageV.toFixed(3)} {t.units.volts}
                    </strong>
                  </div>
                  <div>
                    <span>{t.metrics.anodeOpPotential}</span>
                    <strong data-testid="ledger-e-an-op">
                      {formatHalfCellPotential(snapshot.anodeOperatingPotentialSheV)}
                    </strong>
                  </div>
                  <div>
                    <span>{t.metrics.cathodeOpPotential}</span>
                    <strong data-testid="ledger-e-cat-op">
                      {formatHalfCellPotential(snapshot.cathodeOperatingPotentialSheV)}
                    </strong>
                  </div>
                  <div>
                    <span>{t.metrics.referenceElectrodeOffset}</span>
                    <strong>
                      +{snapshot.referenceElectrodeAgAgClSheV.toFixed(4)} {t.units.volts}
                    </strong>
                  </div>
                  <div>
                    <span>{t.metrics.effectiveConductivity}</span>
                    <strong data-testid="ledger-sigma-t">
                      {snapshot.effectiveElectrolyteConductivitySPerM.toFixed(3)}{' '}
                      {t.units.siemensPerM}
                    </strong>
                  </div>
                  <div>
                    <span>{t.metrics.bioTempActivity}</span>
                    <strong data-testid="ledger-fbio-t">
                      {(snapshot.biologicalTempActivityFactor * 100).toFixed(1)} {t.units.percent}
                    </strong>
                  </div>
                  <div>
                    <span>{t.metrics.bioPhActivity}</span>
                    <strong data-testid="ledger-fbio-ph">
                      {(snapshot.biologicalPhActivityFactor * 100).toFixed(1)} {t.units.percent}
                    </strong>
                  </div>
                </div>
                <div className="electrochem-scope-box" data-testid="electrochemistry-scope-note">
                  <p>{t.research.electrochemistryLedger.ocvConventionNote}</p>
                  <p>
                    <strong>{t.research.electrochemistryLedger.scopeNoteTitle}</strong>{' '}
                    {t.research.electrochemistryLedger.scopeNoteBody}
                  </p>
                </div>
              </>
            )}
          </section>

          <section className="card" data-testid="cathode-orr-diagnostics">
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
                <span>{t.metrics.biofilmThickness}</span>
                <strong>
                  {snapshot.biofilmThicknessUm.toFixed(1)} {t.units.micrometers} (
                  {(snapshot.biofilmCoverage * 100).toFixed(0)}%)
                </strong>
              </div>
              <div>
                <span>{t.metrics.instantaneousCe}</span>
                <strong>
                  {(snapshot.outputs.instantaneousCe * 100).toFixed(1)} {t.units.percent} (CE+Y{' '}
                  {((snapshot.outputs.instantaneousCe + snapshot.instantaneousYieldFraction) * 100).toFixed(1)}%)
                </strong>
              </div>
              {!isL0 && (
                <div>
                  <span>{t.metrics.oxygenInhibition}</span>
                  <strong>
                    {(snapshot.outputs.oxygenInhibitionFactor * 100).toFixed(1)} {t.units.percent}
                  </strong>
                </div>
              )}
              <div>
                <span>{t.metrics.cathodePowerDensity}</span>
                <strong>
                  {snapshot.cathodePowerDensityMWPerM2.toFixed(1)} {t.units.milliwattsPerM2}
                </strong>
              </div>
              <div>
                <span>{t.metrics.volumetricPowerDensity}</span>
                <strong>
                  {snapshot.volumetricPowerDensityWPerM3.toFixed(2)} {t.units.wattsPerM3}
                </strong>
              </div>
              <div>
                <span>{t.metrics.cathodeCurrentDensity}</span>
                <strong>
                  {snapshot.cathodeCurrentDensityApm2.toFixed(2)} {t.units.amperesPerM2}
                </strong>
              </div>
              {!isL0 && (
                <>
                  <div>
                    <span>{t.metrics.cathodeTafelSlope}</span>
                    <strong>
                      {snapshot.cathodeTafelSlopeMvPerDec.toFixed(1)} {t.units.mvPerDec}
                    </strong>
                  </div>
                  <div>
                    <span>{t.metrics.cathodeLimitingCurrent}</span>
                    <strong>
                      {snapshot.cathodeLimitingCurrentDensityApm2.toFixed(2)} {t.units.amperesPerM2}
                    </strong>
                  </div>
                  <div>
                    <span>{t.metrics.cathodeOverpotential}</span>
                    <strong>
                      {(snapshot.cathodeOverpotentialV * 1000).toFixed(1)} {t.units.millivolts}
                    </strong>
                  </div>
                  <div>
                    <span>{t.metrics.oxygenOrrFlux}</span>
                    <strong>
                      {(snapshot.oxygenOrrFluxMolPerS * 1e9).toFixed(2)} {t.units.nmolPerS}
                    </strong>
                  </div>
                  <div>
                    <span>{t.metrics.oxygenCrossoverFlux}</span>
                    <strong>
                      {(snapshot.oxygenCrossoverFluxMolPerS * 1e9).toFixed(2)} {t.units.nmolPerS}
                    </strong>
                  </div>
                </>
              )}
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

      {activeTab === 'validate' && (
        <ValidationCalibrationTab
          sim={sim}
          t={t}
          locale={locale}
          session={validationSession}
          onSessionChange={setValidationSession}
        />
      )}

      {activeTab === 'runs' && (
        <SweepsCompareTab
          liveConfig={config}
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
          locale={locale}
        />
      )}
    </div>
  );
}
