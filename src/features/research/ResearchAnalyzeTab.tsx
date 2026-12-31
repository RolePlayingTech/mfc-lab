import { useRef, useState } from 'react';
import type { CustomCathodeProfileRevision } from '../../data/catalogs/customComponents.ts';
import type { CustomAnodeProfileRevision } from '../../data/catalogs/customMaterials.ts';
import { CATALOG_SCHEMA_VERSION } from '../../data/catalogs/materials.ts';
import { formatExponentialLocale, formatFixedLocale } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import { formatPolarizationCsv } from '../../simulation/analytics.ts';
import { sheToAgAgClV } from '../../simulation/constants.ts';
import { buildManifestCatalogProvenance, resolveElectrodeAreas } from '../../simulation/engine.ts';
import {
  parseImportedManifestConfig,
  serializeSimulationJson,
} from '../../simulation/serialization.ts';
import {
  CURRENT_SCHEMA_VERSION,
  type ExperimentManifest,
  type MatchedMaterialCompareResult,
  type PolarizationPeakStatus,
} from '../../simulation/types.ts';
import type { SimulationController } from '../../worker/useSimulationWorker.ts';
import { formatResistanceLabel } from './ExternalLoadControl.tsx';
import { LimitingMechanismPanel } from './LimitingMechanismPanel.tsx';
import {
  MatchedMaterialOverlayCard,
  type MatchedOverlayAxis,
} from './MatchedMaterialOverlayCard.tsx';
import {
  CathodeTafelChart,
  HalfCellPolarizationChart,
  L2PorousAnodeProfileChart,
  LossBreakdownChart,
  PolarizationChart,
  SensitivityTornadoChart,
} from './AnalysisMiniCharts.tsx';
import {
  downloadBlobSafe,
  localizePhysicsSanityCheck,
  MAX_IMPORT_FILE_BYTES,
} from './researchI18n.ts';

export interface ResearchAnalyzeTabProps {
  sim: SimulationController;
  t: TranslationDictionary;
  locale: Locale;
  refScale: 'SHE' | 'AgAgCl';
  onRefScaleChange: (scale: 'SHE' | 'AgAgCl') => void;
  compareAxis: MatchedOverlayAxis;
  compareMaterialId: string;
  customAnodes?: readonly CustomAnodeProfileRevision[];
  customCathodes?: readonly CustomCathodeProfileRevision[];
  activeMatchedCompare: MatchedMaterialCompareResult | null;
  matchedCompareLoading: boolean;
  matchedCompareError: string | null;
  onCompareAxisChange: (nextAxis: MatchedOverlayAxis) => void;
  onCompareMaterialChange: (nextId: string) => void;
  onScrollToExperiment: () => void;
}

export function ResearchAnalyzeTab({
  sim,
  t,
  locale,
  refScale,
  onRefScaleChange,
  compareAxis,
  compareMaterialId,
  customAnodes = [],
  customCathodes = [],
  activeMatchedCompare,
  matchedCompareLoading,
  matchedCompareError,
  onCompareAxisChange,
  onCompareMaterialChange,
  onScrollToExperiment,
}: ResearchAnalyzeTabProps) {
  const { liveConfig: config, resolvedLiveConfig, reference, canSaveReference } = sim;
  const {
    snapshot,
    polarization,
    polarizationAnalysis,
    sensitivity,
    limitingDiagnosis,
    sanityChecks,
  } = reference;

  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isL0 = config.fidelity === 'L0';
  const { anodeAreaM2, cathodeAreaM2 } = resolveElectrodeAreas(config);
  const anodeAreaCm2 = anodeAreaM2 * 10000;
  const cathodeAreaCm2 = cathodeAreaM2 * 10000;
  const areaRatioAcToAa = cathodeAreaM2 / Math.max(1e-9, anodeAreaM2);

  const localizedCompareLabel = activeMatchedCompare
    ? activeMatchedCompare.kind === 'anode'
      ? (t.research.materialLabels.anodes[activeMatchedCompare.sideB.materialId]?.name ??
        activeMatchedCompare.sideB.materialName)
      : (t.research.materialLabels.cathodes[activeMatchedCompare.sideB.materialId]?.name ??
        activeMatchedCompare.sideB.materialName)
    : undefined;

  const formatHalfCellPotential = (eSheV: number): string => {
    const val = refScale === 'SHE' ? eSheV : sheToAgAgClV(eSheV, config.temperatureK);
    const sign = val >= 0 ? '+' : '−';
    const unitLabel =
      refScale === 'SHE'
        ? t.research.electrochemistryLedger.scaleShe
        : t.research.electrochemistryLedger.scaleAgAgCl;
    return `${sign}${formatFixedLocale(Math.abs(val), 3, locale)} ${t.units.volts} ${unitLabel}`;
  };

  const formatOptimalLoadCell = (
    optOhm: number | null,
    status: PolarizationPeakStatus
  ): string => {
    if (status === 'resolved_interior' && optOhm !== null && Number.isFinite(optOhm)) {
      return formatResistanceLabel(optOhm, t.units.ohms, locale);
    }
    if (status === 'unresolved_upper_bound') return t.research.diagnostics.peakUnresolvedUpper;
    if (status === 'unresolved_lower_bound') return t.research.diagnostics.peakUnresolvedLower;
    return t.research.diagnostics.peakUnresolvedNone;
  };

  const handleExportJson = () => {
    if (!canSaveReference) return;
    const manifest: ExperimentManifest = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      catalogSchemaVersion: CATALOG_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      kind: 'reference',
      config: resolvedLiveConfig,
      catalogProvenance: buildManifestCatalogProvenance(resolvedLiveConfig),
      ...(resolvedLiveConfig.researchOverrides && resolvedLiveConfig.researchOverrides.length > 0
        ? { parameterOverrides: resolvedLiveConfig.researchOverrides }
        : {}),
      latestSnapshot: snapshot,
      polarization,
    };
    downloadBlobSafe(
      `mfc-lab-${resolvedLiveConfig.topology}-manifest.json`,
      serializeSimulationJson(manifest, 2),
      'application/json'
    );
  };

  const handleExportPolarizationCsv = () => {
    if (!canSaveReference) return;
    downloadBlobSafe(
      `mfc-lab-${resolvedLiveConfig.topology}-polarization.csv`,
      formatPolarizationCsv(polarization, resolvedLiveConfig, refScale),
      'text/csv'
    );
  };

  const handleImportManifest = async (file: File | undefined) => {
    if (!file) return;
    setImportError(null);
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setImportError(t.research.validation.csvTooLargeError);
      return;
    }
    try {
      const text = await file.text();
      const result = parseImportedManifestConfig(text, config);
      if (!result.ok || !result.config) {
        setImportError(
          result.errors.length > 0
            ? `${t.warnings.invalidManifest} (${result.errors.join('; ')})`
            : t.warnings.invalidManifest
        );
        return;
      }
      sim.setLiveConfig(result.config);
    } catch {
      setImportError(t.warnings.invalidManifest);
    }
  };

  return (
    <>
      <div className="inline-info row-between">
        <span>{t.reference.analysisTitle}</span>
        <button type="button" className="btn-snap" onClick={onScrollToExperiment}>
          ↓ {t.app.jumpToExperiment}
        </button>
      </div>

      <LimitingMechanismPanel
        diagnosis={limitingDiagnosis}
        peakStatus={polarizationAnalysis.peakStatus}
        t={t}
        locale={locale}
      />

      <section className="card" data-testid="l2-profile-card">
        <h3>{t.research.diagnostics.l2Profile.title}</h3>
        <L2PorousAnodeProfileChart profile={snapshot.l2Profile} t={t} locale={locale} />
      </section>

      <MatchedMaterialOverlayCard
        config={config}
        axis={compareAxis}
        compareMaterialId={compareMaterialId}
        customAnodes={customAnodes}
        customCathodes={customCathodes}
        result={activeMatchedCompare}
        loading={matchedCompareLoading}
        error={matchedCompareError}
        onAxisChange={onCompareAxisChange}
        onCompareMaterialChange={onCompareMaterialChange}
        t={t}
        locale={locale}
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
          compareLabel={localizedCompareLabel}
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
          comparePeakStatus={activeMatchedCompare?.sideB.polarizationAnalysis.peakStatus}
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
          peakStatus={polarizationAnalysis.peakStatus}
          anodeAreaCm2={anodeAreaCm2}
          cathodeAreaCm2={cathodeAreaCm2}
          frozenStateCaption
          t={t}
          locale={locale}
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
                onClick={() => onRefScaleChange('SHE')}
              >
                SHE
              </button>
              <button
                type="button"
                className={refScale === 'AgAgCl' ? 'active' : ''}
                aria-pressed={refScale === 'AgAgCl'}
                onClick={() => onRefScaleChange('AgAgCl')}
              >
                Ag/AgCl
              </button>
            </div>
          )}
        </div>
        <HalfCellPolarizationChart
          points={polarization}
          comparePoints={activeMatchedCompare?.sideB.polarization}
          compareLabel={localizedCompareLabel}
          operatingPoint={polarizationAnalysis.fixedLoadPoint}
          peakPowerPoint={polarizationAnalysis.peakPowerPoint}
          refScale={refScale}
          temperatureK={config.temperatureK}
          isL0={isL0}
          anodeAreaCm2={anodeAreaCm2}
          cathodeAreaCm2={cathodeAreaCm2}
          t={t}
          locale={locale}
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
            activeMatchedCompare?.kind === 'cathode' ? localizedCompareLabel : undefined
          }
          t={t}
          locale={locale}
        />
      </section>

      <section className="card">
        <h3>{t.research.lossBreakdown}</h3>
        <LossBreakdownChart
          lossBreakdown={snapshot.outputs.lossBreakdown}
          ohmicBreakdown={snapshot.outputs.ohmicBreakdown}
          solverStatus={snapshot.outputs.solverStatus}
          t={t}
          locale={locale}
        />
      </section>

      <section className="card">
        <h3>{t.research.sensitivityTornado}</h3>
        <SensitivityTornadoChart bars={sensitivity} t={t} locale={locale} />
      </section>

      <section className="card">
        <h3>{t.research.physicsChecks}</h3>
        <ul className="checks-list" data-testid="ref-physics-checks">
          {sanityChecks.map((chk) => (
            <li key={chk.id} className={chk.passed ? 'check-pass' : 'check-warn'}>
              <span>{chk.passed ? '✓' : '!'}</span>
              <span>{localizePhysicsSanityCheck(chk, locale)}</span>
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
                onClick={() => onRefScaleChange('SHE')}
              >
                SHE
              </button>
              <button
                type="button"
                className={refScale === 'AgAgCl' ? 'active' : ''}
                aria-pressed={refScale === 'AgAgCl'}
                onClick={() => onRefScaleChange('AgAgCl')}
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
                  {formatFixedLocale(snapshot.outputs.reversibleVoltageV, 3, locale)} {t.units.volts}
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
                  +{formatFixedLocale(snapshot.referenceElectrodeAgAgClSheV, 4, locale)}{' '}
                  {t.units.volts}
                </strong>
              </div>
              <div>
                <span>{t.metrics.effectiveConductivity}</span>
                <strong data-testid="ledger-sigma-t">
                  {formatFixedLocale(snapshot.effectiveElectrolyteConductivitySPerM, 3, locale)}{' '}
                  {t.units.siemensPerM}
                </strong>
              </div>
              <div>
                <span>{t.metrics.bioTempActivity}</span>
                <strong data-testid="ledger-fbio-t">
                  {formatFixedLocale(snapshot.biologicalTempActivityFactor * 100, 1, locale)}{' '}
                  {t.units.percent}
                </strong>
              </div>
              <div>
                <span>{t.metrics.bioPhActivity}</span>
                <strong data-testid="ledger-fbio-ph">
                  {formatFixedLocale(snapshot.biologicalPhActivityFactor * 100, 1, locale)}{' '}
                  {t.units.percent}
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
            <strong data-testid="ledger-reversible-emf">
              {formatFixedLocale(snapshot.outputs.reversibleVoltageV * 1000, 1, locale)}{' '}
              {t.units.millivolts}
            </strong>
          </div>
          <div>
            <span>{t.metrics.internalResistance}</span>
            <strong data-testid="diag-ohmic-resistance">
              {formatResistanceLabel(snapshot.outputs.ohmicResistanceOhm, t.units.ohms, locale)}
            </strong>
          </div>
          <div>
            <span>{t.metrics.apparentInternalResistance}</span>
            <strong data-testid="diag-apparent-resistance">
              {formatResistanceLabel(
                snapshot.outputs.apparentInternalResistanceOhm,
                t.units.ohms,
                locale
              )}
            </strong>
          </div>
          <div>
            <span>{t.metrics.differentialPolarizationResistance}</span>
            <strong data-testid="diag-differential-resistance">
              {formatResistanceLabel(
                snapshot.outputs.differentialPolarizationResistanceOhm,
                t.units.ohms,
                locale
              )}
            </strong>
          </div>
          {snapshot.outputs.porousAnodeOhmicEquivalentOhm !== null && (
            <div>
              <span>{t.metrics.porousAnodeOhmicEquivalent}</span>
              <strong data-testid="diag-porous-ohmic-eq">
                {formatResistanceLabel(
                  snapshot.outputs.porousAnodeOhmicEquivalentOhm,
                  t.units.ohms,
                  locale
                )}
              </strong>
            </div>
          )}
          <div>
            <span>{t.metrics.optimalLoadResistance}</span>
            <strong
              data-testid="diag-optimal-resistance"
              data-peak-status={polarizationAnalysis.peakStatus}
            >
              {formatOptimalLoadCell(
                polarizationAnalysis.optimalResistanceOhm,
                polarizationAnalysis.peakStatus
              )}
            </strong>
          </div>
          <div>
            <span>{t.parameters.currentCod}</span>
            <strong>
              {formatFixedLocale(snapshot.state.codKgPerM3, 4, locale)} {t.units.kgCodPerM3}
            </strong>
          </div>
          <div>
            <span>{t.metrics.biofilmThickness}</span>
            <strong>
              {formatFixedLocale(snapshot.biofilmThicknessUm, 1, locale)} {t.units.micrometers} (
              {formatFixedLocale(snapshot.biofilmCoverage * 100, 0, locale)}%)
            </strong>
          </div>
          <div>
            <span>{t.metrics.instantaneousCe}</span>
            <strong>
              {formatFixedLocale(snapshot.outputs.instantaneousCe * 100, 1, locale)}{' '}
              {t.units.percent} (CE+Y{' '}
              {formatFixedLocale(
                (snapshot.outputs.instantaneousCe + snapshot.instantaneousYieldFraction) * 100,
                1,
                locale
              )}
              %)
            </strong>
          </div>
          {!isL0 && (
            <div>
              <span>{t.metrics.oxygenInhibition}</span>
              <strong>
                {formatFixedLocale(snapshot.outputs.oxygenInhibitionFactor * 100, 1, locale)}{' '}
                {t.units.percent}
              </strong>
            </div>
          )}
          <div>
            <span>{t.metrics.cathodePowerDensity}</span>
            <strong>
              {formatFixedLocale(snapshot.cathodePowerDensityMWPerM2, 1, locale)}{' '}
              {t.units.milliwattsPerM2}
            </strong>
          </div>
          <div>
            <span>{t.metrics.volumetricPowerDensity}</span>
            <strong>
              {formatFixedLocale(snapshot.volumetricPowerDensityWPerM3, 2, locale)}{' '}
              {t.units.wattsPerM3}
            </strong>
          </div>
          <div>
            <span>{t.metrics.cathodeCurrentDensity}</span>
            <strong>
              {formatFixedLocale(snapshot.cathodeCurrentDensityApm2, 2, locale)}{' '}
              {t.units.amperesPerM2}
            </strong>
          </div>
          <div>
            <span>{t.metrics.electrodeAreaRatio}</span>
            <strong data-testid="diagnostics-area-ratio">
              {formatFixedLocale(areaRatioAcToAa, 2, locale)} (
              {formatFixedLocale(cathodeAreaCm2, 0, locale)} /{' '}
              {formatFixedLocale(anodeAreaCm2, 0, locale)} {t.units.squareCm})
            </strong>
          </div>
          {!isL0 && (
            <>
              <div>
                <span>{t.metrics.cathodeTafelSlope}</span>
                <strong>
                  {formatFixedLocale(snapshot.cathodeTafelSlopeMvPerDec, 1, locale)}{' '}
                  {t.units.mvPerDec}
                </strong>
              </div>
              <div>
                <span>{t.metrics.cathodeLimitingCurrent}</span>
                <strong>
                  {formatFixedLocale(snapshot.cathodeLimitingCurrentDensityApm2, 2, locale)}{' '}
                  {t.units.amperesPerM2}
                </strong>
              </div>
              <div>
                <span>{t.metrics.cathodeOverpotential}</span>
                <strong>
                  {formatFixedLocale(snapshot.cathodeOverpotentialV * 1000, 1, locale)}{' '}
                  {t.units.millivolts}
                </strong>
              </div>
              <div>
                <span>{t.metrics.oxygenOrrFlux}</span>
                <strong>
                  {formatFixedLocale(snapshot.oxygenOrrFluxMolPerS * 1e9, 2, locale)}{' '}
                  {t.units.nmolPerS}
                </strong>
              </div>
              <div>
                <span>{t.metrics.oxygenCrossoverFlux}</span>
                <strong>
                  {formatFixedLocale(snapshot.oxygenCrossoverFluxMolPerS * 1e9, 2, locale)}{' '}
                  {t.units.nmolPerS}
                </strong>
              </div>
            </>
          )}
          <div>
            <span>{t.research.codBalanceResidual}</span>
            <strong>{formatExponentialLocale(snapshot.massBalanceResidualKg, 2, locale)} kg</strong>
          </div>
          <div>
            <span>{t.research.voltageBalanceResidual}</span>
            <strong data-testid="voltage-balance-residual">
              {formatFixedLocale(snapshot.voltageBalanceResidualV * 1000, 2, locale)}{' '}
              {t.units.millivolts}
            </strong>
          </div>
        </div>
        <p className="catalog-note" style={{ marginTop: 8, marginBottom: 0 }}>
          {t.reference.jumpToTimeExperimentNote}
        </p>
      </section>

      <section className="card">
        <div className="export-row-3">
          <button type="button" disabled={!canSaveReference} onClick={handleExportJson}>
            {t.research.exportJson}
          </button>
          <button type="button" disabled={!canSaveReference} onClick={handleExportPolarizationCsv}>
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
  );
}
