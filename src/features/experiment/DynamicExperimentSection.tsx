import { useMemo, useState } from 'react';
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
import type { TranslationDictionary } from '../../i18n/types.ts';
import { UnitConversions } from '../../simulation/constants.ts';
import { buildManifestCatalogProvenance } from '../../simulation/engine.ts';
import { serializeSimulationJson } from '../../simulation/serialization.ts';
import type { ConfigDiffField, ExperimentManifest, SavedRun } from '../../simulation/types.ts';
import type { SimulationController } from '../../worker/useSimulationWorker.ts';
import {
  EfficiencyEnergyTrajectoryChart,
  ElectricalTrajectoryChart,
  SubstrateBiologyTrajectoryChart,
} from './ExperimentCharts.tsx';

interface DynamicExperimentSectionProps {
  sim: SimulationController;
  t: TranslationDictionary;
  sceneSource: 'reference' | 'experiment';
  onSceneSourceChange: (source: 'reference' | 'experiment') => void;
  savedRuns: SavedRun[];
  onSaveExperimentTrajectory: () => void;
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
      return t.parameters.anodeMaterial;
    case 'cathodeMaterialId':
      return t.parameters.cathodeMaterial;
    case 'surfaceTreatmentId':
      return t.parameters.surfaceTreatment;
    case 'membraneMaterialId':
      return t.parameters.membraneType;
    case 'microbeId':
      return t.parameters.microbeSpecies;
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
  t: TranslationDictionary
): string {
  if (typeof val === 'boolean') return val ? t.experiment.drift.boolOn : t.experiment.drift.boolOff;
  if (typeof val === 'string') {
    if (key === 'conductivityBasis') {
      return val === 'measured_at_operating_T'
        ? t.parameters.conductivityBasisOperatingT
        : t.parameters.conductivityBasisRef25;
    }
    return val;
  }
  switch (key) {
    case 'externalResistanceOhm':
      return Number.isFinite(val) ? `${Math.round(val)} ${t.units.ohms}` : t.parameters.openCircuitToggle;
    case 'temperatureK':
      return `${UnitConversions.kelvinToCelsius(val).toFixed(1)} ${t.units.celsius}`;
    case 'ph':
    case 'catholytePh':
      return val.toFixed(1);
    case 'flowRateM3PerS':
      return val <= 1e-15 ? t.parameters.batchMode : t.parameters.continuousMode;
    case 'initialCodKgPerM3':
    case 'influentCodKgPerM3':
      return `${UnitConversions.kgPerM3ToMgPerL(val).toFixed(0)} ${t.units.mgPerL}`;
    case 'anodeAreaM2':
    case 'cathodeAreaM2':
    case 'electrodeAreaM2':
      return `${(val * 10000).toFixed(0)} ${t.units.squareCm}`;
    case 'catalystLoadingMgPerCm2':
      return `${val.toFixed(2)} ${t.units.mgPerCm2}`;
    case 'airSideRelativeHumidity':
    case 'airSideOxygenMoleFraction':
      return `${(val * 100).toFixed(1)} ${t.units.percent}`;
    case 'electrodeSpacingM':
    case 'geometry.widthM':
    case 'geometry.heightM':
    case 'geometry.depthM':
      return `${(val * 100).toFixed(1)} ${t.units.centimeters}`;
    case 'anodeVolumeM3':
      return `${(val * 1e6).toFixed(0)} ${t.units.milliliters}`;
    case 'electrolyteConductivitySPerM':
      return `${val.toFixed(2)} ${t.units.siemensPerM}`;
    case 'internalResistanceOhm':
      return `${Math.round(val)} ${t.units.ohms}`;
    default:
      return Number.isFinite(val) ? val.toPrecision(3) : String(val);
  }
}

function formatDiffItem(field: ConfigDiffField, t: TranslationDictionary): string {
  return `${formatDiffFieldLabel(field.key, t)}: ${formatDiffValue(field.key, field.previousValue, t)} → ${formatDiffValue(field.key, field.currentValue, t)}`;
}

export function DynamicExperimentSection({
  sim,
  t,
  sceneSource,
  onSceneSourceChange,
  savedRuns,
  onSaveExperimentTrajectory,
}: DynamicExperimentSectionProps) {
  const { experiment, configDiff } = sim;
  const {
    config: expCfg,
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
  const [dismissedDriftSig, setDismissedDriftSig] = useState<string | null>(null);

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

  const anodeName = getAnodeMaterial(expCfg.anodeMaterialId).name;
  const cathodeName = getCathodeMaterial(expCfg.cathodeMaterialId).name;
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
      'time_s,day,voltage_V,current_A,current_density_A_m2,power_W,power_density_W_m2,cod_kg_m3,cod_removal_fraction,biomass_kg_m3,biofilm_coverage,cumulative_ce,instantaneous_ce,cumulative_charge_C,cumulative_energy_J\n';
    const rows = history
      .map(
        (h) =>
          `${h.timeS.toFixed(1)},${(h.timeS / 86400).toFixed(4)},${h.voltageV.toExponential(5)},${h.currentA.toExponential(5)},${h.currentDensityApm2.toExponential(5)},${h.powerW.toExponential(5)},${h.powerDensityWpm2.toExponential(5)},${h.codKgPerM3.toExponential(5)},${h.codRemovalFraction.toFixed(5)},${h.biomassKgPerM3.toExponential(5)},${h.biofilmCoverage.toFixed(5)},${h.coulombicEfficiency.toFixed(5)},${h.instantaneousCe.toFixed(5)},${h.cumulativeChargeC.toExponential(5)},${h.cumulativeEnergyJ.toExponential(5)}`
      )
      .join('\n');
    downloadBlob(`mfc-lab-${expCfg.topology}-experiment-${durationDays}d.csv`, header + rows, 'text/csv');
  };

  const handleExportJson = () => {
    const manifest: ExperimentManifest = {
      schemaVersion: expCfg.schemaVersion,
      catalogSchemaVersion: CATALOG_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      kind: 'experiment',
      config: expCfg,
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
    downloadBlob(
      `mfc-lab-${expCfg.topology}-experiment-manifest.json`,
      serializeSimulationJson(manifest, 2),
      'application/json'
    );
  };

  const stabilizationDetailText = (() => {
    if (stabilization.status === 'stabilized' && stabilization.stabilizedAtTimeS !== null) {
      return `${t.experiment.stabilization.stabilized} (${t.experiment.stabilization.stabilizedAtPrefix} ${(stabilization.stabilizedAtTimeS / 86400).toFixed(1)})`;
    }
    if (stabilization.status === 'evolving' && stabilization.maxRelativeDriftPct !== null) {
      return `${t.experiment.stabilization.evolving} (${t.experiment.stabilization.maxDriftPrefix}: ${stabilization.maxRelativeDriftPct.toFixed(1)}%)`;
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
        </div>
      </div>

      {/* L1 Startup Limitations Disclosure */}
      {expCfg.fidelity === 'L1' && (
        <div className="exp-disclosure" role="note">
          <strong>{t.experiment.startupDisclosureTitle}</strong> {t.experiment.startupDisclosureBody}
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
            {EXPERIMENT_DURATIONS.map((days) => (
              <button
                key={days}
                type="button"
                className={durationDays === days ? 'active' : ''}
                aria-pressed={durationDays === days}
                data-duration={days}
                onClick={() => sim.expSetDuration(days)}
              >
                {days} {t.experiment.daysUnit}
              </button>
            ))}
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
            {expTempC.toFixed(1)} {t.units.celsius} ·{' '}
            {expCfg.topology === 'dual-chamber-hcell'
              ? `pH_a ${expCfg.ph.toFixed(1)} / pH_c ${expCfg.catholytePh.toFixed(1)}`
              : `pH ${expCfg.ph.toFixed(1)}`}{' '}
            · {expCodMgL.toFixed(0)} {t.units.mgPerL}
          </span>
        </div>
      </div>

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
                  {formatDiffItem(f, t)}
                </li>
              ))}
            </ul>
          </div>
          <div className="drift-banner-actions">
            {canApplyInterventionNow && (
              <button
                type="button"
                className="btn-primary"
                data-testid="drift-apply-intervention"
                onClick={() => {
                  setDismissedDriftSig(null);
                  sim.expApplyIntervention();
                }}
              >
                {t.experiment.drift.applyIntervention} ({t.experiment.events.appliedAtDay}{' '}
                {elapsedDays.toFixed(1)})
              </button>
            )}
            <button
              type="button"
              className={!canApplyInterventionNow ? 'btn-primary' : ''}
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
              data-testid="exp-play-pause"
              onClick={() => (running ? sim.expPause() : sim.expPlay())}
            >
              {running ? t.experiment.controls.pause : t.experiment.controls.run}
            </button>
            <button type="button" onClick={() => sim.expStep(3600)} data-testid="exp-step-1h">
              +1h
            </button>
            <button type="button" onClick={() => sim.expStep(86400)} data-testid="exp-step-1d">
              +1d
            </button>
            <button
              type="button"
              onClick={() => {
                setDismissedDriftSig(null);
                sim.expReset({ syncFromLive: false });
              }}
              data-testid="exp-reset"
            >
              {t.experiment.controls.reset}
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
              {t.timeline.days} {remHours.toFixed(1)}
              {t.timeline.hours}
            </strong>
            <span className="muted">
              / {durationDays} {t.experiment.daysUnit} ({progressPct.toFixed(0)}%)
            </span>
          </div>
        </div>

        {/* Progress Bar + Interactive Scrubber + Neutral Milestones */}
        <div className="exp-seek-row">
          <div className="exp-scrubber-wrap">
            <div
              className="exp-progress-track"
              role="progressbar"
              aria-label={t.experiment.controls.progressLabel}
              aria-valuenow={Math.round(progressPct)}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className="exp-progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
            <input
              type="range"
              className="exp-seek-slider"
              aria-label={t.experiment.controls.seekLabel}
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
        <div className="exp-kpi-card">
          <span className="exp-kpi-label">{t.metrics.voltage}</span>
          <strong>
            {expSnap.outputs.voltageV.toFixed(3)} {t.units.volts}
          </strong>
          <small>
            OCV {(expSnap.outputs.reversibleVoltageV * 1000).toFixed(0)} {t.units.millivolts}
          </small>
        </div>
        <div className="exp-kpi-card">
          <span className="exp-kpi-label">{t.metrics.currentDensity}</span>
          <strong>
            {expSnap.outputs.currentDensityApm2.toFixed(2)} {t.units.amperesPerM2}
          </strong>
          <small>
            {(expSnap.outputs.currentA * 1000).toFixed(2)} {t.units.milliamperes}
          </small>
        </div>
        <div className="exp-kpi-card">
          <span className="exp-kpi-label">{t.metrics.powerDensity}</span>
          <strong>
            {(expSnap.outputs.powerDensityWpm2 * 1000).toFixed(1)} {t.units.milliwattsPerM2}
          </strong>
          <small>
            {(expSnap.outputs.powerW * 1000).toFixed(2)} {t.units.milliwatts}
          </small>
        </div>
        <div className="exp-kpi-card">
          <span className="exp-kpi-label">{t.metrics.codRemaining}</span>
          <strong>
            {(expSnap.state.codKgPerM3 * 1000).toFixed(0)} {t.units.mgPerL}
          </strong>
          <small>
            {t.metrics.codRemoved}: {(expSnap.codRemovalFraction * 100).toFixed(1)} {t.units.percent}
          </small>
        </div>
        <div className="exp-kpi-card">
          <span className="exp-kpi-label">{t.metrics.biomass}</span>
          <strong>
            {(expSnap.state.biomassKgPerM3 * 1000).toFixed(0)} {t.units.mgPerL}
          </strong>
          <small>
            {t.metrics.biofilmProxy}: {(expSnap.biofilmCoverage * 100).toFixed(0)} {t.units.percent}
          </small>
        </div>
        <div className="exp-kpi-card">
          <span className="exp-kpi-label">{t.metrics.cumulativeCe}</span>
          <strong>
            {(expSnap.coulombicEfficiency * 100).toFixed(1)} {t.units.percent}
          </strong>
          <small>
            {t.metrics.instantaneousCe}: {(expSnap.outputs.instantaneousCe * 100).toFixed(1)}%
          </small>
        </div>
        <div className="exp-kpi-card">
          <span className="exp-kpi-label">{t.metrics.cumulativeEnergy}</span>
          <strong>
            {expEnergyMwh.toFixed(2)} {t.units.milliwattHours}
          </strong>
          <small>
            {expSnap.state.cumulativeChargeC.toFixed(1)} {t.units.coulombs}
          </small>
        </div>
        <div className="exp-kpi-card">
          <span className="exp-kpi-label">{t.experiment.stabilization.label}</span>
          <strong>{t.experiment.stabilization[stabilization.status]}</strong>
          <small>
            {stabilization.maxRelativeDriftPct !== null
              ? `${t.experiment.stabilization.maxDriftPrefix}: ${stabilization.maxRelativeDriftPct.toFixed(2)}%`
              : `${stabilization.criteria.windowHours}h / ≥${stabilization.criteria.minHours}h`}
          </small>
        </div>
      </div>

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
        />
        <SubstrateBiologyTrajectoryChart
          history={history}
          events={events}
          compareHistory={comparedRun?.history}
          compareName={comparedRun?.name}
          t={t}
        />
        <EfficiencyEnergyTrajectoryChart
          history={history}
          events={events}
          compareHistory={comparedRun?.history}
          compareName={comparedRun?.name}
          t={t}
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
            <ul className="events-log-list" data-testid="exp-events-list">
              {events.map((ev, idx) => (
                <li key={ev.id} className="event-log-item">
                  <span className="event-badge">
                    {t.experiment.charts.eventMarkerPrefix}
                    {idx + 1} · {t.experiment.events.appliedAtDay} {(ev.timeS / 86400).toFixed(1)}
                  </span>
                  <span className="event-detail">
                    {ev.changes.map((c) => formatDiffItem(c, t)).join(' · ')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card">
          <h3>{t.experiment.ledgerTitle}</h3>
          <div className="exp-ledger-split">
            <div className="metrics-table">
              <div>
                <span>{t.research.codBalanceResidual}</span>
                <strong>{expSnap.massBalanceResidualKg.toExponential(2)} kg</strong>
              </div>
              <div>
                <span>{t.research.voltageBalanceResidual}</span>
                <strong>
                  {(expSnap.voltageBalanceResidualV * 1000).toFixed(2)} {t.units.millivolts}
                </strong>
              </div>
              <div>
                <span>{t.metrics.cumulativeCharge}</span>
                <strong>
                  {expSnap.state.cumulativeChargeC.toFixed(2)} {t.units.coulombs}
                </strong>
              </div>
              <div>
                <span>{t.metrics.internalResistance}</span>
                <strong>
                  {expSnap.outputs.effectiveInternalResistanceOhm.toFixed(1)} {t.units.ohms}
                </strong>
              </div>
            </div>

            <ul className="checks-list" data-testid="exp-physics-checks">
              {sanityChecks.map((chk) => (
                <li key={chk.id} className={chk.passed ? 'check-pass' : 'check-warn'}>
                  <span>{chk.passed ? '✓' : '!'}</span>
                  <span>{chk.detail}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
