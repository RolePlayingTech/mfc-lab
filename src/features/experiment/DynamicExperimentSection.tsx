import { memo, useMemo, useRef, useState } from 'react';
import {
  CATALOG_SCHEMA_VERSION,
  getAnodeMaterial,
  getCathodeMaterial,
} from '../../data/catalogs/materials.ts';
import {
  EXPERIMENT_DURATIONS,
  EXPERIMENT_SPEED_OPTIONS,
  getExperimentMilestoneDays,
  INOCULUM_CONDITIONS,
} from '../../data/presets.ts';
import {
  formatCompactLocaleNumber,
  formatExponentialLocale,
  formatFixedLocale,
} from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import { UnitConversions } from '../../simulation/constants.ts';
import { buildManifestCatalogProvenance } from '../../simulation/engine.ts';
import {
  assessDurationShorteningImpact,
  buildProtocolManifest,
  EVENT_TIME_EPS_S,
  type ExperimentProtocolManifest,
  validateAndMigrateProtocolManifest,
} from '../../simulation/protocolManifest.ts';
import { serializeSimulationJson } from '../../simulation/serialization.ts';
import type {
  ConfigDiffField,
  ExperimentDurationDays,
  ExperimentManifest,
  SavedRun,
} from '../../simulation/types.ts';
import type { SimulationController } from '../../worker/useSimulationWorker.ts';
import { triggerFileDownload } from '../shared/exportUtils.ts';
import {
  EfficiencyEnergyTrajectoryChart,
  ElectricalTrajectoryChart,
  SubstrateBiologyTrajectoryChart,
} from './ExperimentCharts.tsx';
import { PROTOCOL_I18N } from './protocolI18n.ts';
import '../research/sweeps.css';

interface DynamicExperimentSectionProps {
  sim: SimulationController;
  t: TranslationDictionary;
  /** Optional explicit locale (auto-derived from dictionary if omitted so App.tsx stays backward-compatible) */
  locale?: Locale;
  sceneSource: 'reference' | 'experiment';
  onSceneSourceChange: (source: 'reference' | 'experiment') => void;
  savedRuns: SavedRun[];
  onSaveExperimentTrajectory: () => void;
}

const MAX_PROTOCOL_FILE_BYTES = 5 * 1024 * 1024;

function formatPhysicsCheckDetail(detail: string, locale: Locale): string {
  if (locale !== 'pl') return detail;
  return detail
    .replace('|ΔCOD|', '|ΔChZT|')
    .replace('(open_circuit)', '(obwód otwarty)')
    .replace('(non_converged)', '(brak zbieżności)')
    .replace('(infeasible)', '(brak rozwiązania)')
    .replace('(supply_limited)', '(limit dopływu)')
    .replace('(transport_limited)', '(limit transportu)');
}

function formatDiffFieldLabel(key: string, t: TranslationDictionary): string {
  switch (key) {
    case 'externalResistanceOhm':
      return t.parameters.externalResistance;
    case 'temperatureK':
      return t.parameters.temperature;
    case 'ph':
      return t.parameters.ph;
    case 'catholytePh':
      return t.parameters.catholytePh;
    case 'conductivityBasis':
      return t.parameters.conductivityBasisLabel;
    case 'flowRateM3PerS':
      return t.parameters.operationMode;
    case 'influentCodKgPerM3':
      return t.parameters.influentCod;
    case 'initialCodKgPerM3':
      return t.parameters.initialCod;
    case 'topology':
      return t.app.topologyLabel;
    case 'fidelity':
      return t.research.fidelitySelector;
    case 'anodeMaterialId':
    case 'customAnodeProfile':
      return t.parameters.anodeMaterial;
    case 'cathodeMaterialId':
      return t.parameters.cathodeMaterial;
    case 'surfaceTreatmentId':
      return t.parameters.surfaceTreatment;
    case 'membraneMaterialId':
      return t.parameters.membraneType;
    case 'membraneThicknessM':
      return t.parameters.separator.thicknessSlider;
    case 'microbeId':
      return t.parameters.microbeSpecies;
    case 'substrateType':
      return t.parameters.substrateType;
    case 'gdlId':
      return t.parameters.gdlSelector;
    case 'catalystLoadingMgPerCm2':
      return t.parameters.catalystLoading;
    case 'airSideRelativeHumidity':
      return t.parameters.airSideHumidity;
    case 'airSideOxygenMoleFraction':
      return t.parameters.airSideOxygen;
    case 'researchOverrides':
      return t.parameters.cathodeResearchOverrides;
    case 'anodeAreaM2':
      return t.parameters.anodeArea;
    case 'cathodeAreaM2':
      return t.parameters.cathodeArea;
    case 'electrodeAreaM2':
      return t.parameters.electrodeArea;
    case 'electrodeSpacingM':
      return t.parameters.electrodeSpacing;
    case 'anodeThicknessM':
      return t.parameters.anodeThickness;
    case 'anodeThicknessState':
      return t.parameters.anodeThicknessStateLabel;
    case 'anodeActiveFaces':
      return t.parameters.anodeActiveFacesLabel;
    case 'anodeCollectorGeometry':
      return t.parameters.anodeCollectorLabel;
    case 'gapConvention':
      return t.parameters.gapConventionLabel;
    case 'electrolyteConductivitySPerM':
      return t.parameters.electrolyteConductivity;
    case 'anodeVolumeM3':
      return t.parameters.reactorVolume;
    case 'geometry.widthM':
      return t.parameters.chamberWidth;
    case 'geometry.heightM':
      return t.parameters.chamberHeight;
    case 'geometry.depthM':
      return t.parameters.chamberDepth;
    case 'internalResistanceOhm':
      return t.parameters.manualInternalResistance;
    case 'deriveInternalResistance':
      return t.parameters.deriveResistance;
    default:
      return key;
  }
}

function formatDiffValue(
  key: string,
  val: string | number | boolean,
  t: TranslationDictionary,
  locale: Locale
): string {
  if (typeof val === 'boolean') return val ? t.experiment.drift.boolOn : t.experiment.drift.boolOff;
  if (typeof val === 'string') {
    if (key === 'conductivityBasis') {
      return val === 'measured_at_operating_T'
        ? t.parameters.conductivityBasisOperatingT
        : t.parameters.conductivityBasisRef25;
    }
    if (
      key === 'substrateType' &&
      (val === 'acetate' || val === 'lactate' || val === 'glucose' || val === 'wastewater')
    ) {
      return t.parameters.substrates[val];
    }
    if (
      key === 'anodeThicknessState' &&
      (val === 'dry_nominal' || val === 'wet_uncompressed' || val === 'compressed_in_cell')
    ) {
      return t.parameters.anodeThicknessStates[val];
    }
    if (
      key === 'anodeCollectorGeometry' &&
      (val === 'back_plate' || val === 'titanium_core_spine' || val === 'edge_frame')
    ) {
      return t.parameters.anodeCollectors[val];
    }
    if (key === 'membraneThicknessM' && val === 'reference') {
      return t.parameters.separator.referenceThickness;
    }
    if (key === 'gapConvention') {
      return val === 'fixed_chamber_depth'
        ? t.parameters.gapFixedDepth
        : t.parameters.gapKeepConstant;
    }
    return val;
  }
  switch (key) {
    case 'externalResistanceOhm':
      return Number.isFinite(val) ? `${Math.round(val)} ${t.units.ohms}` : t.parameters.openCircuitToggle;
    case 'temperatureK':
      return `${formatFixedLocale(UnitConversions.kelvinToCelsius(val), 1, locale)} ${t.units.celsius}`;
    case 'ph':
    case 'catholytePh':
      return formatFixedLocale(val, 1, locale);
    case 'flowRateM3PerS':
      return val <= 1e-15 ? t.parameters.batchMode : t.parameters.continuousMode;
    case 'initialCodKgPerM3':
    case 'influentCodKgPerM3':
      return `${formatFixedLocale(UnitConversions.kgPerM3ToMgPerL(val), 0, locale)} ${t.units.mgPerL}`;
    case 'anodeAreaM2':
    case 'cathodeAreaM2':
    case 'electrodeAreaM2':
      return `${formatFixedLocale(val * 10000, 0, locale)} ${t.units.squareCm}`;
    case 'catalystLoadingMgPerCm2':
      return `${formatFixedLocale(val, 2, locale)} ${t.units.mgPerCm2}`;
    case 'airSideRelativeHumidity':
    case 'airSideOxygenMoleFraction':
      return `${formatFixedLocale(val * 100, 1, locale)} ${t.units.percent}`;
    case 'electrodeSpacingM':
    case 'geometry.widthM':
    case 'geometry.heightM':
    case 'geometry.depthM':
      return `${formatFixedLocale(val * 100, 1, locale)} ${t.units.centimeters}`;
    case 'anodeThicknessM':
      return `${formatFixedLocale(val * 1000, 1, locale)} ${t.units.millimeters}`;
    case 'membraneThicknessM':
      return val < 1e-3
        ? `${formatFixedLocale(val * 1e6, 0, locale)} ${t.units.micrometers}`
        : `${formatFixedLocale(val * 1000, 1, locale)} ${t.units.millimeters}`;
    case 'anodeActiveFaces':
      return val === 2 ? t.parameters.anodeActiveFaceTwo : t.parameters.anodeActiveFaceOne;
    case 'anodeVolumeM3':
      return `${formatFixedLocale(val * 1e6, 0, locale)} ${t.units.milliliters}`;
    case 'electrolyteConductivitySPerM':
      return `${formatFixedLocale(val, 2, locale)} ${t.units.siemensPerM}`;
    case 'internalResistanceOhm':
      return `${Math.round(val)} ${t.units.ohms}`;
    default:
      return Number.isFinite(val) ? formatCompactLocaleNumber(val, locale) : String(val);
  }
}

function formatDiffItem(field: ConfigDiffField, t: TranslationDictionary, locale: Locale): string {
  return `${formatDiffFieldLabel(field.key, t)}: ${formatDiffValue(field.key, field.previousValue, t, locale)} → ${formatDiffValue(field.key, field.currentValue, t, locale)}`;
}

export const DynamicExperimentSection = memo(function DynamicExperimentSection({
  sim,
  t,
  locale,
  sceneSource,
  onSceneSourceChange,
  savedRuns,
  onSaveExperimentTrajectory,
}: DynamicExperimentSectionProps) {
  const effectiveLocale: Locale =
    locale ?? (t.experiment.controls.run === 'Run' ? 'en' : 'pl');
  const pt = PROTOCOL_I18N[effectiveLocale];

  const { experiment, configDiff } = sim;
  const {
    config: expCfg,
    initialConfig: expInitCfg,
    initialState: expInitState,
    snapshot: expSnap,
    history,
    events,
    stabilization,
    sanityChecks,
    initialCondition,
    durationDays,
    runState,
    running,
    speedMultiplier,
  } = experiment;

  const [compareRunId, setCompareRunId] = useState<string>('');
  const [mobileScopeOpen, setMobileScopeOpen] = useState(false);
  const [dismissedDriftSig, setDismissedDriftSig] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<{
    manifest: ExperimentProtocolManifest;
    migratedFrom: string | null;
    migrationNotes: readonly string[];
  } | null>(null);
  const [protocolImportErrors, setProtocolImportErrors] = useState<readonly string[]>([]);
  const [protocolStatusNotice, setProtocolStatusNotice] = useState<string | null>(null);
  const [pendingShortenDays, setPendingShortenDays] = useState<ExperimentDurationDays | null>(null);
  const protocolFileRef = useRef<HTMLInputElement>(null);

  const pendingShortenImpact = useMemo(() => {
    if (pendingShortenDays === null || pendingShortenDays === durationDays) return null;
    const impact = assessDurationShorteningImpact(events, pendingShortenDays, EVENT_TIME_EPS_S);
    return impact.requiresConfirmation ? impact : null;
  }, [pendingShortenDays, durationDays, events]);

  const trajectoryRuns = useMemo(
    () => savedRuns.filter((r) => Array.isArray(r.history) && r.history.length >= 2),
    [savedRuns]
  );
  const comparedRun = trajectoryRuns.find((r) => r.id === compareRunId) ?? null;

  const elapsedS = expSnap.state.timeS;
  const elapsedDays = elapsedS / 86400;
  const wholeDays = Math.floor(elapsedDays);
  const remHours = (elapsedS % 86400) / 3600;
  const progressPct = Math.min(100, (elapsedDays / durationDays) * 100);
  const isExperimentActive = elapsedS > 0 || running || events.length > 0;
  const isConfigFrozen = isExperimentActive || configDiff.hasDiff;

  // Deterministic drift signature so "Keep frozen config" dismisses only the acknowledged diff
  const driftSignature = useMemo(() => {
    if (!configDiff.hasDiff) return '';
    return configDiff.fields.map((f) => `${f.key}:${String(f.currentValue)}`).join('|');
  }, [configDiff]);

  const showDriftBanner = configDiff.hasDiff && dismissedDriftSig !== driftSignature;
  const showDismissedDriftPill = configDiff.hasDiff && dismissedDriftSig === driftSignature;
  const canApplyInterventionNow = isExperimentActive && configDiff.canApplyAsIntervention;
  const isWorkerFatal = sim.workerHealth === 'fatal';
  const isExperimentUnavailable = sim.workerHealth !== 'healthy';

  const anodeName =
    t.research.materialLabels.anodes[expCfg.anodeMaterialId]?.name ??
    getAnodeMaterial(expCfg.anodeMaterialId, expCfg.customAnodeProfile).name;
  const cathodeName =
    t.research.materialLabels.cathodes[expCfg.cathodeMaterialId]?.name ??
    getCathodeMaterial(expCfg.cathodeMaterialId).name;
  const expTempC = UnitConversions.kelvinToCelsius(expCfg.temperatureK);
  const expCodMgL = UnitConversions.kgPerM3ToMgPerL(expCfg.initialCodKgPerM3);
  const expEnergyMwh = UnitConversions.joulesToWh(expSnap.state.cumulativeEnergyJ) * 1000;
  const milestones = getExperimentMilestoneDays(durationDays);

  const speedLabelMap: Record<(typeof EXPERIMENT_SPEED_OPTIONS)[number]['id'], string> = {
    '1x': t.experiment.controls.speed1x,
    '1h': t.experiment.controls.speed1h,
    '6h': t.experiment.controls.speed6h,
    '30d60s': t.experiment.controls.speed30d60s,
    '1d': t.experiment.controls.speed1d,
  };

  const handleExportCsv = () => {
    const header =
      'time_s,day,voltage_V,current_A,current_density_A_m2,power_W,power_density_W_m2,cod_kg_m3,cod_removal_fraction,biomass_kg_m3,biofilm_coverage,biofilm_thickness_um,suspended_biomass_mg_L,attached_active_g_m2,attached_inactive_g_m2,acclimation_fraction,substrate_compat,cod_flux_eet_kg_s,cod_flux_aer_kg_s,cod_flux_noneet_kg_s,instantaneous_yield_fraction,cumulative_ce,instantaneous_ce,cumulative_charge_C,cumulative_energy_J\n';
    const rows = history
      .map(
        (h) =>
          `${h.timeS.toFixed(1)},${(h.timeS / 86400).toFixed(4)},${h.voltageV.toExponential(5)},${h.currentA.toExponential(5)},${h.currentDensityApm2.toExponential(5)},${h.powerW.toExponential(5)},${h.powerDensityWpm2.toExponential(5)},${h.codKgPerM3.toExponential(5)},${h.codRemovalFraction.toFixed(5)},${h.biomassKgPerM3.toExponential(5)},${h.biofilmCoverage.toFixed(5)},${h.biofilmThicknessUm.toFixed(3)},${h.suspendedBiomassMgPerL.toFixed(3)},${h.attachedActiveBiofilmGPerM2.toFixed(4)},${h.attachedInactiveBiofilmGPerM2.toFixed(4)},${h.acclimationFraction.toFixed(4)},${h.substrateCompatibilityFactor.toFixed(3)},${h.codFluxElectrogenicKgPerS.toExponential(5)},${h.codFluxAerobicCrossoverKgPerS.toExponential(5)},${h.codFluxCompetingAnaerobicKgPerS.toExponential(5)},${h.instantaneousYieldFraction.toFixed(5)},${h.coulombicEfficiency.toFixed(5)},${h.instantaneousCe.toFixed(5)},${h.cumulativeChargeC.toExponential(5)},${h.cumulativeEnergyJ.toExponential(5)}`
      )
      .join('\n');
    triggerFileDownload(
      `mfc-lab-${expCfg.topology}-experiment-${durationDays}d.csv`,
      header + rows,
      'text/csv;charset=utf-8'
    );
  };

  const handleExportJson = () => {
    const manifest: ExperimentManifest & { initialConfig: typeof expInitCfg } = {
      schemaVersion: expCfg.schemaVersion,
      catalogSchemaVersion: CATALOG_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      kind: 'experiment',
      config: expCfg,
      initialConfig: expInitCfg,
      catalogProvenance: buildManifestCatalogProvenance(expCfg),
      ...(expCfg.researchOverrides && expCfg.researchOverrides.length > 0
        ? { parameterOverrides: expCfg.researchOverrides }
        : {}),
      latestSnapshot: expSnap,
      initialCondition,
      durationDays,
      events,
      stabilization,
      historyPoints: history.length,
      history,
    };
    triggerFileDownload(
      `mfc-lab-${expCfg.topology}-experiment-manifest.json`,
      serializeSimulationJson(manifest, 2),
      'application/json;charset=utf-8'
    );
  };

  const handleExportProtocolV08 = () => {
    const protocolManifest = buildProtocolManifest({
      kind: 'experiment_protocol',
      initialConfig: expInitCfg,
      finalConfig: expCfg,
      initialCondition,
      initialState: expInitState,
      durationDays,
      interventions: events,
      latestSnapshot: expSnap,
      stabilization,
      history,
    });
    triggerFileDownload(
      `mfc-lab-${expInitCfg.topology}-protocol-v0.8.json`,
      serializeSimulationJson(protocolManifest, 2),
      'application/json;charset=utf-8'
    );
  };

  const handleImportProtocolFile = async (file: File | undefined) => {
    if (!file) return;
    setProtocolImportErrors([]);
    setProtocolStatusNotice(null);
    setPendingImport(null);
    if (file.size > MAX_PROTOCOL_FILE_BYTES) {
      setProtocolImportErrors([pt.importFileTooLarge]);
      return;
    }
    let raw: string;
    try {
      raw = await file.text();
    } catch {
      setProtocolImportErrors([pt.importFileReadFailed]);
      return;
    }
    let res: ReturnType<typeof validateAndMigrateProtocolManifest>;
    try {
      res = validateAndMigrateProtocolManifest(raw, sim.liveConfig);
    } catch (err) {
      setProtocolImportErrors([
        err instanceof Error && err.message.trim().length > 0
          ? `${pt.importUnexpectedError} (${err.message})`
          : pt.importUnexpectedError,
      ]);
      return;
    }
    if (!res.ok || !res.manifest) {
      setProtocolImportErrors(res.errors.length > 0 ? res.errors : [pt.importInvalidFallback]);
      return;
    }
    setPendingImport({
      manifest: res.manifest,
      migratedFrom: res.migratedFrom,
      migrationNotes: res.migrationNotes,
    });
  };

  const stabilizationDetailText = (() => {
    if (stabilization.status === 'stabilized' && stabilization.stabilizedAtTimeS !== null) {
      return `${t.experiment.stabilization.stabilized} (${t.experiment.stabilization.stabilizedAtPrefix} ${formatFixedLocale(stabilization.stabilizedAtTimeS / 86400, 1, effectiveLocale)})`;
    }
    if (stabilization.status === 'evolving' && stabilization.maxRelativeDriftPct !== null) {
      return `${t.experiment.stabilization.evolving} (${t.experiment.stabilization.maxDriftPrefix}: ${formatFixedLocale(stabilization.maxRelativeDriftPct, 1, effectiveLocale)}%)`;
    }
    return t.experiment.stabilization[stabilization.status];
  })();

  return (
    <section
      id="dynamic-experiment"
      className="experiment-band"
      aria-labelledby="dynamic-experiment-heading"
    >
      {/* Header Row */}
      <div className="exp-header">
        <div className="exp-title-block">
          <div className="exp-title-line">
            <h2 id="dynamic-experiment-heading">{t.experiment.sectionTitle}</h2>
            <span className={`pill status-pill status-${runState}`} data-testid="exp-run-state">
              {t.experiment.runState[runState]}
            </span>
            <span
              className={`pill stab-pill stab-${stabilization.status}`}
              title={t.experiment.stabilization.criterionCaption}
              data-testid="exp-stabilization-pill"
            >
              {stabilizationDetailText}
            </span>
          </div>
          <p className="exp-subtitle">{t.experiment.sectionSubtitle}</p>
        </div>

        <div className="exp-header-actions">
          <button
            type="button"
            className={sceneSource === 'experiment' ? 'btn-primary' : ''}
            aria-pressed={sceneSource === 'experiment'}
            onClick={() => onSceneSourceChange(sceneSource === 'experiment' ? 'reference' : 'experiment')}
          >
            {sceneSource === 'experiment' ? t.experiment.viewingInScene : t.experiment.viewInScene}
          </button>
          <button type="button" onClick={onSaveExperimentTrajectory} data-testid="save-trajectory-btn">
            + {t.experiment.saveTrajectory}
          </button>
          <button type="button" onClick={handleExportCsv}>
            {t.experiment.exportCsv}
          </button>
          <button type="button" onClick={handleExportJson}>
            {t.experiment.exportJson}
          </button>
          <button
            type="button"
            onClick={handleExportProtocolV08}
            data-testid="exp-export-protocol-v08"
          >
            {pt.exportProtocolV08}
          </button>
          <button
            type="button"
            onClick={() => protocolFileRef.current?.click()}
            data-testid="exp-import-protocol"
          >
            {pt.importProtocol}
          </button>
          <input
            ref={protocolFileRef}
            type="file"
            accept="application/json"
            style={{ display: 'none' }}
            data-testid="exp-import-protocol-input"
            onChange={(e) => {
              void handleImportProtocolFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {/* Validated Protocol Import Summary & Explicit Load Choice */}
      {pendingImport && (
        <div className="protocol-import-card" role="region" data-testid="protocol-import-summary">
          <strong>{pt.importSummaryTitle}</strong>
          <div className="protocol-import-meta">
            <span>
              v{pendingImport.manifest.schemaVersion}
              {pendingImport.migratedFrom
                ? ` (${pt.importMigratedFrom} v${pendingImport.migratedFrom})`
                : ''}
            </span>
            <span>
              {pt.importFidelity}: <strong>{pendingImport.manifest.initialConfig.fidelity}</strong>
            </span>
            <span>
              {pt.importInitialCondition}:{' '}
              <strong>{t.experiment.inoculum[pendingImport.manifest.initialCondition]}</strong>
            </span>
            <span>
              {pt.importDuration}: <strong>{pendingImport.manifest.durationDays} {t.experiment.daysUnit}</strong>
            </span>
            <span>
              {pt.importInterventions}: <strong>{pendingImport.manifest.interventions.length}</strong>
            </span>
            <span>
              {pt.importSeed}: <strong>{pendingImport.manifest.seed}</strong>
            </span>
          </div>
          {pendingImport.migrationNotes.length > 0 && (
            <div className="muted" style={{ fontSize: '0.73rem' }}>
              {pendingImport.migrationNotes.join(' ')}
            </div>
          )}
          <div className="protocol-import-actions">
            <button
              type="button"
              className="btn-primary"
              disabled={isWorkerFatal}
              data-testid="protocol-import-load-band2"
              onClick={() => {
                setDismissedDriftSig(null);
                sim.expLoadProtocolManifest(pendingImport.manifest, { autoPlay: false });
                setPendingImport(null);
                setProtocolStatusNotice(pt.loadedBand2Notice);
              }}
            >
              {pt.loadBand2Replay}
            </button>
            <button
              type="button"
              disabled={isWorkerFatal}
              data-testid="protocol-import-apply-live"
              onClick={() => {
                sim.setLiveConfig(pendingImport.manifest.initialConfig);
                setPendingImport(null);
                setProtocolStatusNotice(pt.appliedLiveNotice);
              }}
            >
              {pt.applyInitialToLive}
            </button>
            <button
              type="button"
              className="btn-small"
              onClick={() => setPendingImport(null)}
            >
              {pt.dismissImport}
            </button>
          </div>
        </div>
      )}

      {protocolImportErrors.length > 0 && (
        <div className="banner-error" role="alert" data-testid="protocol-import-error" style={{ marginTop: 8 }}>
          <strong>{pt.importInvalidTitle}:</strong> {protocolImportErrors.join('; ')}
        </div>
      )}

      {protocolStatusNotice && (
        <div className="inline-info" role="status" data-testid="protocol-import-notice" style={{ marginTop: 8 }}>
          {protocolStatusNotice}
        </div>
      )}

      {/* L1/L2 Startup Limitations Disclosure (expanded on desktop; collapsible 1-line bar on narrow mobile) */}
      {expCfg.fidelity !== 'L0' && (
        <div
          className={`exp-disclosure${mobileScopeOpen ? ' mobile-scope-open' : ''}`}
          role="note"
        >
          <div className="exp-disclosure-head">
            <strong>{t.experiment.startupDisclosureTitle}</strong>
            <button
              type="button"
              className="btn-small exp-disclosure-toggle"
              aria-expanded={mobileScopeOpen}
              onClick={() => setMobileScopeOpen((prev) => !prev)}
            >
              {mobileScopeOpen ? pt.scopeToggleHide : pt.scopeToggleShow}{' '}
              {mobileScopeOpen ? '▴' : '▾'}
            </button>
          </div>
          <span className="exp-disclosure-body">{t.experiment.startupDisclosureBody}</span>
        </div>
      )}

      {/* Setup & Frozen Snapshot Summary Row */}
      <div className="exp-setup-row">
        <div className="exp-control-group">
          <span className="exp-group-label">{t.experiment.initialConditionLabel}</span>
          <div
            className="segmented"
            role="group"
            aria-label={t.experiment.initialConditionLabel}
          >
            {INOCULUM_CONDITIONS.map((cond) => (
              <button
                key={cond.id}
                type="button"
                className={initialCondition === cond.id ? 'active' : ''}
                aria-pressed={initialCondition === cond.id}
                data-inoculum={cond.id}
                onClick={() => sim.expSetInitialCondition(cond.id)}
              >
                {t.experiment.inoculum[cond.id]}
              </button>
            ))}
          </div>
        </div>

        <div className="exp-control-group">
          <span className="exp-group-label">{t.experiment.durationLabel}</span>
          <div className="segmented" role="group" aria-label={t.experiment.durationLabel}>
            {EXPERIMENT_DURATIONS.map((days) => {
              const shortenImpact = assessDurationShorteningImpact(events, days, EVENT_TIME_EPS_S);
              return (
                <button
                  key={days}
                  type="button"
                  className={durationDays === days ? 'active' : ''}
                  aria-pressed={durationDays === days}
                  disabled={isExperimentUnavailable}
                  data-duration={days}
                  data-requires-prune-confirm={shortenImpact.requiresConfirmation ? 'true' : undefined}
                  title={
                    shortenImpact.requiresConfirmation ? pt.durationShortenTooltipHint : undefined
                  }
                  onClick={() => {
                    if (isExperimentUnavailable) return;
                    if (days === durationDays) {
                      setPendingShortenDays(null);
                      return;
                    }
                    if (shortenImpact.requiresConfirmation) {
                      setPendingShortenDays(days);
                      return;
                    }
                    setPendingShortenDays(null);
                    sim.expSetDuration(days);
                  }}
                >
                  {days} {t.experiment.daysUnit}
                </button>
              );
            })}
          </div>
        </div>

        <div className="exp-snapshot-summary">
          <span
            className={`pill ${isConfigFrozen ? 'pill-frozen' : 'pill-synced'}`}
            data-testid="exp-sync-badge"
          >
            {isConfigFrozen ? t.experiment.frozenBadge : t.experiment.syncedBadge}
          </span>
          <span className="exp-snapshot-text">
            {t.topologies[expCfg.topology].shortName} · {expCfg.fidelity} · {anodeName} / {cathodeName} ·{' '}
            {Number.isFinite(expCfg.externalResistanceOhm)
              ? `${Math.round(expCfg.externalResistanceOhm)} ${t.units.ohms}`
              : t.parameters.openCircuitToggle}{' '}
            · {expCfg.flowRateM3PerS <= 1e-15 ? t.parameters.batchMode : t.parameters.continuousMode} ·{' '}
            {formatFixedLocale(expTempC, 1, effectiveLocale)} {t.units.celsius} ·{' '}
            {expCfg.topology === 'dual-chamber-hcell'
              ? `pH_a ${formatFixedLocale(expCfg.ph, 1, effectiveLocale)} / pH_c ${formatFixedLocale(expCfg.catholytePh, 1, effectiveLocale)}`
              : `pH ${formatFixedLocale(expCfg.ph, 1, effectiveLocale)}`}{' '}
            · {formatFixedLocale(expCodMgL, 0, effectiveLocale)} {t.units.mgPerL} ({t.parameters.substrates[expCfg.substrateType]})
          </span>
        </div>
      </div>

      {/* Explicit Confirmation Banner When Shortening Duration Below Logged Interventions (#54) */}
      {pendingShortenImpact && (
        <div
          className="drift-banner"
          role="alert"
          data-testid="exp-duration-shorten-confirm"
        >
          <div className="drift-banner-body">
            <strong>
              {pt.durationShortenConfirmTitle} ({pendingShortenImpact.targetDurationDays}{' '}
              {t.experiment.daysUnit})
            </strong>
            <p>{pt.durationShortenConfirmLead}</p>
            <ul className="drift-diff-list">
              {pendingShortenImpact.affectedInterventions.map((ev) => {
                const evIdx = events.findIndex((item) => item.id === ev.id);
                return (
                  <li key={ev.id} data-affected-intervention={ev.id}>
                    {t.experiment.charts.eventMarkerPrefix}
                    {evIdx >= 0 ? evIdx + 1 : '?'} · {t.experiment.events.appliedAtDay}{' '}
                    {formatFixedLocale(ev.timeS / 86400, 1, effectiveLocale)} —{' '}
                    {ev.changes.map((c) => formatDiffItem(c, t, effectiveLocale)).join(' · ')}
                  </li>
                );
              })}
            </ul>
            <p style={{ marginTop: 4 }}>{pt.durationShortenConfirmReproNote}</p>
          </div>
          <div className="drift-banner-actions">
            <button
              type="button"
              className="btn-primary"
              disabled={isExperimentUnavailable}
              data-testid="exp-duration-confirm-prune"
              onClick={() => {
                if (isExperimentUnavailable) return;
                const targetDays = pendingShortenImpact.targetDurationDays;
                const prunedCount = pendingShortenImpact.affectedInterventions.length;
                setPendingShortenDays(null);
                sim.expSetDuration(targetDays, {
                  futureInterventionsPolicy: 'prune_future_interventions',
                });
                setProtocolStatusNotice(
                  `${pt.durationShortenPrunedPrefix} ${prunedCount} ${pt.durationShortenPrunedSuffix}`
                );
              }}
            >
              {pt.durationShortenConfirmBtn} ({pendingShortenImpact.targetDurationDays}{' '}
              {t.experiment.daysUnit})
            </button>
            <button
              type="button"
              data-testid="exp-duration-cancel-prune"
              onClick={() => setPendingShortenDays(null)}
            >
              {pt.durationShortenCancelBtn} ({durationDays} {t.experiment.daysUnit})
            </button>
          </div>
        </div>
      )}

      {/* Config Drift Banner (Anti-silent-rewrite guard) */}
      {showDriftBanner && (
        <div className="drift-banner" role="alert" data-testid="config-drift-banner">
          <div className="drift-banner-body">
            <strong>{t.experiment.drift.title}</strong>
            <p>
              {canApplyInterventionNow
                ? t.experiment.drift.operatingHint
                : t.experiment.drift.structuralHint}
            </p>
            <ul className="drift-diff-list">
              {configDiff.fields.map((f) => (
                <li key={f.key} data-drift-key={f.key}>
                  {formatDiffItem(f, t, effectiveLocale)}
                </li>
              ))}
            </ul>
          </div>
          <div className="drift-banner-actions">
            {canApplyInterventionNow && (
              <button
                type="button"
                className="btn-primary"
                disabled={isWorkerFatal}
                data-testid="drift-apply-intervention"
                onClick={() => {
                  setDismissedDriftSig(null);
                  sim.expApplyIntervention();
                }}
              >
                {t.experiment.drift.applyIntervention} ({t.experiment.events.appliedAtDay}{' '}
                {formatFixedLocale(elapsedDays, 1, effectiveLocale)})
              </button>
            )}
            <button
              type="button"
              className={!canApplyInterventionNow ? 'btn-primary' : ''}
              disabled={isWorkerFatal}
              data-testid="drift-restart-live"
              onClick={() => {
                setDismissedDriftSig(null);
                sim.expReset({ syncFromLive: true });
              }}
            >
              {t.experiment.drift.restartFromLive}
            </button>
            <button
              type="button"
              data-testid="drift-keep-frozen"
              onClick={() => setDismissedDriftSig(driftSignature)}
            >
              {t.experiment.drift.keepFrozen}
            </button>
          </div>
        </div>
      )}

      {showDismissedDriftPill && (
        <div className="drift-dismissed-bar">
          <span>{t.experiment.drift.frozenDismissedPill}</span>
          <button type="button" className="btn-small" onClick={() => setDismissedDriftSig(null)}>
            {t.experiment.drift.reopenDrift}
          </button>
        </div>
      )}

      {/* Transport, Speed, Progress & Continuous Seek Bar */}
      <div className="exp-transport-card">
        <div className="exp-transport-top">
          <div className="timeline-actions">
            <button
              type="button"
              className="btn-primary"
              disabled={isWorkerFatal}
              data-testid="exp-play-pause"
              onClick={() => (running ? sim.expPause() : sim.expPlay())}
            >
              {running ? t.experiment.controls.pause : t.experiment.controls.run}
            </button>
            <button
              type="button"
              disabled={isWorkerFatal}
              onClick={() => sim.expStep(3600)}
              data-testid="exp-step-1h"
            >
              +1h
            </button>
            <button
              type="button"
              disabled={isWorkerFatal}
              onClick={() => sim.expStep(86400)}
              data-testid="exp-step-1d"
            >
              +1d
            </button>
            <button
              type="button"
              title={pt.replayProtocolTitle}
              disabled={isWorkerFatal || (events.length === 0 && elapsedS === 0)}
              onClick={() => {
                setDismissedDriftSig(null);
                sim.expReplayProtocol({ autoPlay: true });
              }}
              data-testid="exp-replay-protocol"
            >
              ↺ {pt.replayProtocol}
            </button>
            <button
              type="button"
              title={pt.resetSameSettingsTitle}
              disabled={isWorkerFatal}
              onClick={() => {
                setDismissedDriftSig(null);
                sim.expReset({ syncFromLive: false });
              }}
              data-testid="exp-reset"
            >
              {pt.resetSameSettings}
            </button>
          </div>

          <div
            className="segmented"
            role="group"
            aria-label={t.experiment.controls.speedLabel}
          >
            {EXPERIMENT_SPEED_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={speedMultiplier === opt.multiplier ? 'active' : ''}
                aria-pressed={speedMultiplier === opt.multiplier}
                onClick={() => sim.expSetSpeed(opt.multiplier)}
              >
                {speedLabelMap[opt.id]}
              </button>
            ))}
          </div>

          <div className="exp-clock-box" data-testid="exp-clock">
            <strong>
              {wholeDays}
              {t.timeline.days} {formatFixedLocale(remHours, 1, effectiveLocale)}
              {t.timeline.hours}
            </strong>
            <span className="muted">
              / {durationDays} {t.experiment.daysUnit} ({formatFixedLocale(progressPct, 0, effectiveLocale)}%)
            </span>
          </div>
        </div>

        {/* Unified Interactive Scrubber + Progress Fill + Neutral Milestones */}
        <div className="exp-seek-row">
          <div className="exp-scrubber-wrap exp-scrubber-unified">
            <div className="exp-progress-track" aria-hidden="true">
              <div className="exp-progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
            <input
              type="range"
              className="exp-seek-slider"
              aria-label={t.experiment.controls.seekLabel}
              aria-valuetext={`${wholeDays}${t.timeline.days} ${formatFixedLocale(remHours, 1, effectiveLocale)}${t.timeline.hours} (${formatFixedLocale(progressPct, 0, effectiveLocale)}%)`}
              data-testid="exp-seek-slider"
              min={0}
              max={durationDays}
              step={0.25}
              value={Number(elapsedDays.toFixed(2))}
              onChange={(e) => sim.expSeek(Number(e.target.value) * 86400)}
            />
          </div>

          <div className="exp-milestones" role="group" aria-label={t.experiment.controls.seekLabel}>
            {milestones.map((day) => {
              const isEnd = day === durationDays;
              const isActive = Math.abs(elapsedDays - day) < 0.2;
              return (
                <button
                  key={day}
                  type="button"
                  className={isActive ? 'active' : ''}
                  aria-pressed={isActive}
                  data-exp-milestone={isEnd ? 'end' : String(day)}
                  onClick={() => sim.expSeek(day * 86400)}
                >
                  {day === 0
                    ? 't=0'
                    : isEnd
                      ? `${t.experiment.controls.endMilestone} (${day}${t.experiment.controls.dayShort})`
                      : `${day}${t.experiment.controls.dayShort}`}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 8-Metric Dynamic Experiment KPI Strip */}
      <div className="exp-kpi-strip" data-testid="exp-kpi-strip">
        <div className="exp-kpi-card" data-testid="exp-kpi-voltage">
          <span className="exp-kpi-label">{t.metrics.voltage}</span>
          <strong>
            {formatFixedLocale(expSnap.outputs.voltageV, 3, effectiveLocale)} {t.units.volts}
          </strong>
          <small>
            E<sub>emf</sub> {formatFixedLocale(expSnap.outputs.reversibleVoltageV * 1000, 0, effectiveLocale)} {t.units.millivolts}
          </small>
        </div>
        <div className="exp-kpi-card" data-testid="exp-kpi-current">
          <span className="exp-kpi-label">{t.metrics.currentDensity}</span>
          <strong>
            {formatFixedLocale(expSnap.outputs.currentDensityApm2, 2, effectiveLocale)} {t.units.amperesPerM2}
          </strong>
          <small>
            {formatFixedLocale(expSnap.outputs.currentA * 1000, 2, effectiveLocale)} {t.units.milliamperes}
          </small>
        </div>
        <div className="exp-kpi-card" data-testid="exp-kpi-power">
          <span className="exp-kpi-label">{t.metrics.powerDensity}</span>
          <strong>
            {formatFixedLocale(expSnap.outputs.powerDensityWpm2 * 1000, 1, effectiveLocale)} {t.units.milliwattsPerM2}
          </strong>
          <small>
            {formatFixedLocale(expSnap.outputs.powerW * 1000, 2, effectiveLocale)} {t.units.milliwatts}
          </small>
        </div>
        <div className="exp-kpi-card" data-testid="exp-kpi-cod">
          <span className="exp-kpi-label">{t.metrics.codRemaining}</span>
          <strong>
            {formatFixedLocale(expSnap.state.codKgPerM3 * 1000, 0, effectiveLocale)} {t.units.mgPerL}
          </strong>
          <small>
            {t.metrics.codRemoved}: {formatFixedLocale(expSnap.codRemovalFraction * 100, 1, effectiveLocale)} {t.units.percent}
          </small>
        </div>
        <div className="exp-kpi-card" data-testid="exp-kpi-biofilm">
          <span className="exp-kpi-label">{t.metrics.biofilmThickness}</span>
          <strong data-testid="exp-biofilm-thickness">
            {formatFixedLocale(expSnap.biofilmThicknessUm, 1, effectiveLocale)} {t.units.micrometers}
          </strong>
          <small>
            {formatFixedLocale(expSnap.attachedActiveBiofilmGPerM2, 2, effectiveLocale)} {t.units.gPerM2} · {t.metrics.acclimation}{' '}
            {formatFixedLocale(expSnap.acclimationFraction * 100, 0, effectiveLocale)}%
          </small>
        </div>
        <div className="exp-kpi-card" data-testid="exp-kpi-ce">
          <span className="exp-kpi-label">{t.metrics.cumulativeCe}</span>
          <strong>
            {formatFixedLocale(expSnap.coulombicEfficiency * 100, 1, effectiveLocale)} {t.units.percent}
          </strong>
          <small>
            {t.metrics.instantaneousCe}: {formatFixedLocale(expSnap.outputs.instantaneousCe * 100, 1, effectiveLocale)}%
          </small>
        </div>
        <div className="exp-kpi-card" data-testid="exp-kpi-energy">
          <span className="exp-kpi-label">{t.metrics.cumulativeEnergy}</span>
          <strong>
            {formatFixedLocale(expEnergyMwh, 2, effectiveLocale)} {t.units.milliwattHours}
          </strong>
          <small>
            {formatFixedLocale(expSnap.state.cumulativeChargeC, 1, effectiveLocale)} {t.units.coulombs}
          </small>
        </div>
        <div className="exp-kpi-card" data-testid="exp-kpi-stabilization">
          <span className="exp-kpi-label">{t.experiment.stabilization.label}</span>
          <strong>{t.experiment.stabilization[stabilization.status]}</strong>
          <small>
            {stabilization.maxRelativeDriftPct !== null
              ? `${t.experiment.stabilization.maxDriftPrefix}: ${formatFixedLocale(stabilization.maxRelativeDriftPct, 2, effectiveLocale)}%`
              : `${stabilization.criteria.windowHours}h / ≥${stabilization.criteria.minHours}h`}
          </small>
        </div>
      </div>

      {/* 4-State Biofilm & 3-Pathway COD Allocation Strip (L1 / L2) */}
      {expCfg.fidelity !== 'L0' &&
        (() => {
          const fEet = expSnap.codFluxElectrogenicKgPerS;
          const fAer = expSnap.codFluxAerobicCrossoverKgPerS;
          const fNonEet = expSnap.codFluxCompetingAnaerobicKgPerS;
          const fTot = fEet + fAer + fNonEet;
          const pctEet = fTot > 1e-18 ? (fEet / fTot) * 100 : 0;
          const pctAer = fTot > 1e-18 ? (fAer / fTot) * 100 : 0;
          const pctNonEet = fTot > 1e-18 ? (fNonEet / fTot) * 100 : 0;
          const closurePct =
            (expSnap.outputs.instantaneousCe + expSnap.instantaneousYieldFraction) * 100;
          return (
            <div className="exp-bio-pathway-strip" data-testid="exp-bio-pathway-strip">
              <div className="exp-bio-states-row">
                <div className="exp-bio-stat">
                  <span>{t.metrics.activeBiofilm}</span>
                  <strong>
                    {formatFixedLocale(expSnap.attachedActiveBiofilmGPerM2, 2, effectiveLocale)} {t.units.gPerM2}
                  </strong>
                </div>
                <div className="exp-bio-stat">
                  <span>{t.metrics.inactiveBiofilm}</span>
                  <strong>
                    {formatFixedLocale(expSnap.attachedInactiveBiofilmGPerM2, 2, effectiveLocale)} {t.units.gPerM2}
                  </strong>
                </div>
                <div className="exp-bio-stat">
                  <span>{t.metrics.suspendedBiomass}</span>
                  <strong>
                    {formatFixedLocale(expSnap.suspendedBiomassMgPerL, 1, effectiveLocale)} {t.units.mgPerL}
                  </strong>
                </div>
                <div className="exp-bio-stat">
                  <span>{t.metrics.acclimation}</span>
                  <strong>{formatFixedLocale(expSnap.acclimationFraction * 100, 0, effectiveLocale)}%</strong>
                </div>
                <div className="exp-bio-stat">
                  <span>{t.metrics.electronYieldClosure}</span>
                  <strong>{formatFixedLocale(closurePct, 1, effectiveLocale)}% ≤ 100%</strong>
                </div>
              </div>

              <div className="exp-cod-pathway-box" data-testid="exp-cod-pathways">
                <div className="cod-pathway-head">
                  <span className="exp-group-label">{t.metrics.codPathwaysTitle}</span>
                  <span className="muted">
                    {t.parameters.substrates[expCfg.substrateType]} (
                    {Math.round(expSnap.substrateCompatibilityFactor * 100)}%)
                  </span>
                </div>
                <div
                  className="cod-pathway-bar"
                  role="img"
                  aria-label={`${t.metrics.codPathwaysTitle}: ${t.metrics.pathwayEet} ${formatFixedLocale(pctEet, 1, effectiveLocale)}%, ${t.metrics.pathwayAerobic} ${formatFixedLocale(pctAer, 1, effectiveLocale)}%, ${t.metrics.pathwayNonEet} ${formatFixedLocale(pctNonEet, 1, effectiveLocale)}%`}
                >
                  {pctEet > 0.2 && (
                    <div className="cod-seg cod-seg-eet" style={{ width: `${pctEet}%` }} />
                  )}
                  {pctAer > 0.2 && (
                    <div className="cod-seg cod-seg-aer" style={{ width: `${pctAer}%` }} />
                  )}
                  {pctNonEet > 0.2 && (
                    <div className="cod-seg cod-seg-noneet" style={{ width: `${pctNonEet}%` }} />
                  )}
                </div>
                <div className="cod-pathway-legend">
                  <span className="legend-item">
                    <i className="dot dot-teal" /> {t.metrics.pathwayEet}:{' '}
                    <strong>{formatFixedLocale(pctEet, 1, effectiveLocale)}%</strong>
                  </span>
                  <span className="legend-item">
                    <i className="dot dot-amber" /> {t.metrics.pathwayAerobic}:{' '}
                    <strong>{formatFixedLocale(pctAer, 1, effectiveLocale)}%</strong>
                  </span>
                  <span className="legend-item">
                    <i className="dot dot-purple" /> {t.metrics.pathwayNonEet}:{' '}
                    <strong>{formatFixedLocale(pctNonEet, 1, effectiveLocale)}%</strong>
                  </span>
                </div>
              </div>
            </div>
          );
        })()}

      {/* Trajectory Overlay Selector */}
      <div className="exp-overlay-bar">
        <label className="exp-overlay-select">
          <span>{t.experiment.charts.compareTrajectoryLabel}:</span>
          <select
            value={compareRunId}
            onChange={(e) => setCompareRunId(e.target.value)}
            data-testid="compare-trajectory-select"
          >
            <option value="">{t.experiment.charts.compareNone}</option>
            {trajectoryRuns.map((run) => (
              <option key={run.id} value={run.id}>
                {run.name}
              </option>
            ))}
          </select>
        </label>
        <span className="muted">{t.experiment.stabilization.criterionCaption}</span>
      </div>

      {/* 3 Synchronized Multi-Metric Trajectory Charts */}
      <div className="exp-charts-grid">
        <ElectricalTrajectoryChart
          history={history}
          events={events}
          compareHistory={comparedRun?.history}
          compareName={comparedRun?.name}
          t={t}
          locale={effectiveLocale}
        />
        <SubstrateBiologyTrajectoryChart
          history={history}
          events={events}
          compareHistory={comparedRun?.history}
          compareName={comparedRun?.name}
          t={t}
          locale={effectiveLocale}
        />
        <EfficiencyEnergyTrajectoryChart
          history={history}
          events={events}
          compareHistory={comparedRun?.history}
          compareName={comparedRun?.name}
          t={t}
          locale={effectiveLocale}
        />
      </div>

      {/* Bottom Row: Logged Interventions Timeline + Experiment Conservation Ledger */}
      <div className="exp-bottom-grid">
        <div className="card">
          <h3>
            {t.experiment.events.title} ({events.length})
          </h3>
          {events.length === 0 ? (
            <p className="muted">{t.experiment.events.empty}</p>
          ) : (
            <>
              <ul className="events-log-list" data-testid="exp-events-list">
                {events.map((ev, idx) => {
                  const isApplied = ev.timeS <= elapsedS + EVENT_TIME_EPS_S;
                  return (
                    <li key={ev.id} className="event-log-item" data-event-applied={isApplied ? 'true' : 'false'}>
                      <span className="event-badge">
                        {t.experiment.charts.eventMarkerPrefix}
                        {idx + 1} · {t.experiment.events.appliedAtDay}{' '}
                        {formatFixedLocale(ev.timeS / 86400, 1, effectiveLocale)}
                        <span
                          className={`protocol-event-status ${
                            isApplied ? 'protocol-event-applied' : 'protocol-event-scheduled'
                          }`}
                        >
                          {isApplied ? pt.appliedBadge : pt.scheduledBadge}
                        </span>
                      </span>
                      <span className="event-detail">
                        {ev.label ? `${ev.label}: ` : ''}
                        {ev.changes.map((c) => formatDiffItem(c, t, effectiveLocale)).join(' · ')}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {events.some((ev) => ev.timeS > elapsedS + EVENT_TIME_EPS_S) && (
                <p className="catalog-note" style={{ marginTop: 6, marginBottom: 0 }}>
                  {pt.futureScheduledHint}
                </p>
              )}
            </>
          )}
        </div>

        <div className="card">
          <h3>{t.experiment.ledgerTitle}</h3>
          <div className="exp-ledger-split">
            <div className="metrics-table">
              <div>
                <span>{t.research.codBalanceResidual}</span>
                <strong>{formatExponentialLocale(expSnap.massBalanceResidualKg, 2, effectiveLocale)} kg</strong>
              </div>
              <div>
                <span>{t.research.voltageBalanceResidual}</span>
                <strong>
                  {formatFixedLocale(expSnap.voltageBalanceResidualV * 1000, 2, effectiveLocale)}{' '}
                  {t.units.millivolts}
                </strong>
              </div>
              <div>
                <span>{t.metrics.cumulativeCharge}</span>
                <strong>
                  {formatFixedLocale(expSnap.state.cumulativeChargeC, 2, effectiveLocale)} {t.units.coulombs}
                </strong>
              </div>
              <div>
                <span>{t.metrics.internalResistance}</span>
                <strong>
                  {formatFixedLocale(expSnap.outputs.effectiveInternalResistanceOhm, 1, effectiveLocale)} {t.units.ohms}
                </strong>
              </div>
            </div>

            <ul className="checks-list" data-testid="exp-physics-checks">
              {sanityChecks.map((chk) => (
                <li key={chk.id} className={chk.passed ? 'check-pass' : 'check-warn'}>
                  <span>{chk.passed ? '✓' : '!'}</span>
                  <span>{formatPhysicsCheckDetail(chk.detail, effectiveLocale)}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
});
