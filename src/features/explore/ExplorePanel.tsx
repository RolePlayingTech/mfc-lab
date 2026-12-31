import { memo } from 'react';
import { MOBILE_COPY } from '../../app/mobileCopy.ts';
import { CORPUS_RANGES } from '../../data/catalogs/corpusRanges.ts';
import {
  DEFAULT_MFC_CONFIG,
  EXPLORE_SCENARIOS,
  getPresetForTopology,
} from '../../data/presets.ts';
import { formatFixedLocale } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import type { ReactorPartId } from '../../scene/types.ts';
import { UnitConversions } from '../../simulation/constants.ts';
import type { SimulationController } from '../../worker/useSimulationWorker.ts';
import { PART_EXPLANATIONS } from '../lab/partExplanations.ts';
import {
  EXTERNAL_LOAD_LOG_MAX,
  EXTERNAL_LOAD_LOG_MIN,
  formatResistanceLabel,
  logSliderValueToResistance,
  resistanceToLogSliderValue,
} from '../research/ExternalLoadControl.tsx';
import { CorpusRangeHint } from '../research/MiniCharts.tsx';

interface ExplorePanelProps {
  sim: SimulationController;
  t: TranslationDictionary;
  locale: Locale;
  selectedPart: ReactorPartId | null;
  onClearSelectedPart: () => void;
  onScrollToExperiment: () => void;
}

export const ExplorePanel = memo(function ExplorePanel({
  sim,
  t,
  locale,
  selectedPart,
  onClearSelectedPart,
  onScrollToExperiment,
}: ExplorePanelProps) {
  const { liveConfig: config, reference } = sim;
  const { snapshot } = reference;
  const powerDensityMwM2 = snapshot.outputs.powerDensityWpm2 * 1000;
  const tempC = UnitConversions.kelvinToCelsius(config.temperatureK);
  const codMgL = UnitConversions.kgPerM3ToMgPerL(config.initialCodKgPerM3);
  const analogies = MOBILE_COPY[locale].exploreAnalogies;

  const powerAnalogy =
    powerDensityMwM2 < 80
      ? analogies.low
      : powerDensityMwM2 < 450
        ? analogies.mid
        : analogies.high;

  const applyScenario = (scenarioId: (typeof EXPLORE_SCENARIOS)[number]['id']) => {
    const scenario = EXPLORE_SCENARIOS.find((s) => s.id === scenarioId);
    if (!scenario) return;
    const base = scenario.configOverrides.topology
      ? getPresetForTopology(scenario.configOverrides.topology)
      : { ...DEFAULT_MFC_CONFIG, geometry: { ...DEFAULT_MFC_CONFIG.geometry } };
    const nextCfg = { ...base, ...scenario.configOverrides };
    sim.setLiveConfig(nextCfg);

    if (scenario.targetBand === 'experiment') {
      sim.expReset({
        syncFromLive: true,
        initialCondition: scenario.initialCondition ?? 'fresh',
        durationDays: scenario.durationDays ?? 30,
        speedMultiplier: scenario.speedMultiplier,
        autoPlay: true,
      });
      onScrollToExperiment();
    }
  };

  return (
    <div className="panel-stack">
      <section className="card">
        <h3>{t.explore.guidedTitle}</h3>
        <ul className="guided-list">
          <li>{t.explore.steps.wastewaterFeed}</li>
          <li>{t.explore.steps.biofilmOxidation}</li>
          <li>{t.explore.steps.electronHarvest}</li>
          <li>{t.explore.steps.protonBalanceAndPower}</li>
        </ul>
      </section>

      <section className="card">
        <h3>{t.explore.scenariosTitle}</h3>
        <div className="scenario-buttons">
          <button type="button" onClick={() => applyScenario('startup')}>
            {t.explore.scenarioStartup}
          </button>
          <button type="button" onClick={() => applyScenario('peak_power')}>
            {t.explore.scenarioPeakPower}
          </button>
          <button type="button" onClick={() => applyScenario('depletion')}>
            {t.explore.scenarioDepletion}
          </button>
          <button type="button" onClick={() => applyScenario('air_vs_hcell')}>
            {t.explore.scenarioAirVsHcell}
          </button>
        </div>
      </section>

      <section className="card">
        <h3>{t.modes.explore.name}</h3>

        <label className="slider-field">
          <div className="slider-header">
            <span>{t.parameters.externalResistance}</span>
            <strong>
              {Number.isFinite(config.externalResistanceOhm)
                ? formatResistanceLabel(config.externalResistanceOhm, t.units.ohms, locale)
                : t.parameters.openCircuitToggle}
            </strong>
          </div>
          <input
            type="range"
            aria-label={t.parameters.externalResistance}
            aria-valuetext={
              Number.isFinite(config.externalResistanceOhm)
                ? formatResistanceLabel(config.externalResistanceOhm, t.units.ohms, locale)
                : t.parameters.openCircuitToggle
            }
            min={EXTERNAL_LOAD_LOG_MIN}
            max={EXTERNAL_LOAD_LOG_MAX}
            step={0.02}
            value={resistanceToLogSliderValue(
              Number.isFinite(config.externalResistanceOhm) ? config.externalResistanceOhm : 1000
            )}
            onChange={(e) =>
              sim.updateLiveConfig({
                externalResistanceOhm: logSliderValueToResistance(Number(e.target.value)),
              })
            }
          />
        </label>

        <label className="slider-field">
          <div className="slider-header">
            <span>{t.parameters.temperature}</span>
            <strong>
              {formatFixedLocale(tempC, 0, locale)} {t.units.celsius}
            </strong>
          </div>
          <input
            type="range"
            min={10}
            max={40}
            step={1}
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
            locale={locale}
            onSnapMedian={() =>
              sim.updateLiveConfig({
                temperatureK: UnitConversions.celsiusToKelvin(CORPUS_RANGES.temperatureC.p50),
              })
            }
          />
        </label>

        <label className="slider-field">
          <div className="slider-header">
            <span>{t.parameters.initialCod}</span>
            <strong>
              {formatFixedLocale(codMgL, 0, locale)} {t.units.mgPerL}
            </strong>
          </div>
          <input
            type="range"
            min={200}
            max={2500}
            step={50}
            value={codMgL}
            onChange={(e) => {
              const kgPerM3 = UnitConversions.mgPerLToKgPerM3(Number(e.target.value));
              sim.updateLiveConfig({
                initialCodKgPerM3: kgPerM3,
                influentCodKgPerM3: kgPerM3,
              });
            }}
          />
        </label>
      </section>

      <section className="card">
        <div className="kpi-grid">
          <div className="kpi">
            <span className="kpi-label">{t.metrics.powerDensity}</span>
            <strong className="kpi-value">
              {formatFixedLocale(powerDensityMwM2, 1, locale)} {t.units.milliwattsPerM2}
            </strong>
            <small>{powerAnalogy}</small>
          </div>
          <div className="kpi">
            <span className="kpi-label">{t.explore.referenceFeedCodLabel}</span>
            <strong className="kpi-value">
              {formatFixedLocale(codMgL, 0, locale)} {t.units.mgPerL}
            </strong>
            <small>
              {t.metrics.biofilmProxy}: {formatFixedLocale(snapshot.biofilmCoverage * 100, 0, locale)}%
            </small>
          </div>
        </div>
      </section>

      {selectedPart && (
        <section className="card card-accent">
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
    </div>
  );
});
