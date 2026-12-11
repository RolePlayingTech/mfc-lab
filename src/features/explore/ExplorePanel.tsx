import { CORPUS_RANGES } from '../../data/catalogs/corpusRanges.ts';
import {
  DEFAULT_MFC_CONFIG,
  EXPLORE_SCENARIOS,
  getPresetForTopology,
} from '../../data/presets.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import type { ReactorPartId } from '../../scene/types.ts';
import { UnitConversions } from '../../simulation/constants.ts';
import type { SimulationController } from '../../worker/useSimulationWorker.ts';
import { CorpusRangeHint } from '../research/MiniCharts.tsx';

interface ExplorePanelProps {
  sim: SimulationController;
  t: TranslationDictionary;
  locale: Locale;
  selectedPart: ReactorPartId | null;
}

const PART_EXPLANATIONS: Record<Locale, Record<ReactorPartId, string>> = {
  pl: {
    anodeChamber: 'Beztlenowa komora ze ściekami — brak tlenu zmusza bakterie do oddawania elektronów na elektrodę.',
    cathodeChamber: 'Napowietrzana komora katodowa, gdzie elektrony, protony i tlen łączą się, tworząc wodę.',
    anodeElectrode: 'Porowata elektroda węglowa lub szczotka grafitowa zbierająca elektrony z biofilmu.',
    cathodeElectrode: 'Elektroda katodowa z katalizatorem (np. Pt/C lub MnO₂), na której zachodzi redukcja tlenu.',
    membrane: 'Membrana jonowymienna (PEM/CEM) przepuszcza jony utrzymujące równowagę ładunku, oddzielając tlen od anody.',
    biofilm: 'Żywa warstwa bakterii elektrogenicznych (np. Geobacter / Shewanella), które utleniają związki organiczne.',
    externalCircuit: 'Przewód zewnętrzny z rezystorem obciążenia — tędy płyną elektrony, wykonując pracę elektryczną.',
    airCathodeWindow: 'Otwarte okno dyfuzyjne PTFE (GDL) dostarczające tlen bezpośrednio z powietrza bez napowietrzania cieczy.',
    tieRods: 'Cztery stalowe pręty gwintowane ze śrubami ściskające płyty akrylowe i uszczelki EPDM.',
    tubing: 'Silikonowe przewody doprowadzające ścieki i odprowadzające oczyszczony odpływ w trybie przepływowym.',
    referenceProbe: 'Elektroda referencyjna Ag/AgCl pozwalająca mierzyć potencjał samej anody podczas badań.',
  },
  en: {
    anodeChamber: 'Oxygen-free wastewater chamber — lack of oxygen forces microbes to donate electrons to the electrode.',
    cathodeChamber: 'Aerated cathode chamber where electrons, protons, and dissolved oxygen combine to form water.',
    anodeElectrode: 'Porous carbon fabric or graphite fiber brush harvesting electrons from the microbial biofilm.',
    cathodeElectrode: 'Catalyzed cathode (e.g. Pt/C or MnO₂) where oxygen reduction completes the circuit.',
    membrane: 'Ion-exchange separator (PEM/CEM) letting balancing ions cross while limiting oxygen crossover.',
    biofilm: 'Living layer of electrogenic microbes (e.g. Geobacter / Shewanella) oxidizing organic wastewater.',
    externalCircuit: 'External copper wire and axial load resistor — electrons travel here to deliver electrical work.',
    airCathodeWindow: 'Open-air PTFE gas-diffusion frame letting ambient O₂ reach the cathode without liquid aeration.',
    tieRods: 'Four stainless-steel threaded tie rods and hex nuts clamping the acrylic plates and EPDM gaskets.',
    tubing: 'Silicone feed and effluent hoses carrying wastewater during continuous-flow operation.',
    referenceProbe: 'Ag/AgCl reference probe used in laboratory MFCs to measure individual electrode potentials.',
  },
};

export function ExplorePanel({ sim, t, locale, selectedPart }: ExplorePanelProps) {
  const { config, snapshot } = sim;
  const powerDensityMwM2 = snapshot.outputs.powerDensityWpm2 * 1000;
  const tempC = UnitConversions.kelvinToCelsius(config.temperatureK);
  const codMgL = UnitConversions.kgPerM3ToMgPerL(config.initialCodKgPerM3);

  const powerAnalogy =
    powerDensityMwM2 < 80
      ? locale === 'pl'
        ? 'Skala mikro-czujnika środowiskowego'
        : 'Micro environmental sensor scale'
      : powerDensityMwM2 < 450
        ? locale === 'pl'
          ? 'Typowy wynik laboratoryjnego ogniwa MFC'
          : 'Typical benchtop MFC lab performance'
        : locale === 'pl'
          ? 'Wysoka gęstość mocy (zasilanie czujnika IoT)'
          : 'High power density (IoT sensor / low-power LED)';

  const applyScenario = (scenarioId: (typeof EXPLORE_SCENARIOS)[number]['id']) => {
    const scenario = EXPLORE_SCENARIOS.find((s) => s.id === scenarioId);
    if (!scenario) return;
    const base = scenario.configOverrides.topology
      ? getPresetForTopology(scenario.configOverrides.topology)
      : { ...DEFAULT_MFC_CONFIG, geometry: { ...DEFAULT_MFC_CONFIG.geometry } };
    sim.reset({ ...base, ...scenario.configOverrides });
    sim.setSpeed(scenario.speedMultiplier);
    sim.play();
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
                ? `${Math.round(config.externalResistanceOhm)} ${t.units.ohms}`
                : t.parameters.openCircuitToggle}
            </strong>
          </div>
          <input
            type="range"
            min={20}
            max={2000}
            step={10}
            value={Number.isFinite(config.externalResistanceOhm) ? config.externalResistanceOhm : 2000}
            onChange={(e) => sim.updateConfig({ externalResistanceOhm: Number(e.target.value) })}
          />
        </label>

        <label className="slider-field">
          <div className="slider-header">
            <span>{t.parameters.temperature}</span>
            <strong>
              {tempC.toFixed(0)} {t.units.celsius}
            </strong>
          </div>
          <input
            type="range"
            min={10}
            max={40}
            step={1}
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
            <span>{t.parameters.initialCod}</span>
            <strong>
              {codMgL.toFixed(0)} {t.units.mgPerL}
            </strong>
          </div>
          <input
            type="range"
            min={200}
            max={2500}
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
        </label>
      </section>

      <section className="card">
        <div className="kpi-grid">
          <div className="kpi">
            <span className="kpi-label">{t.metrics.powerDensity}</span>
            <strong className="kpi-value">
              {powerDensityMwM2.toFixed(1)} {t.units.milliwattsPerM2}
            </strong>
            <small>{powerAnalogy}</small>
          </div>
          <div className="kpi">
            <span className="kpi-label">{t.explore.analogyWaterLabel}</span>
            <strong className="kpi-value">
              {(snapshot.codRemovalFraction * 100).toFixed(1)} {t.units.percent}
            </strong>
            <small>
              {UnitConversions.kgPerM3ToMgPerL(snapshot.state.codKgPerM3).toFixed(0)} {t.units.mgPerL}
            </small>
          </div>
        </div>
      </section>

      {selectedPart && (
        <section className="card card-accent">
          <h4>{t.reactorParts[selectedPart]}</h4>
          <p className="anatomy-text">{PART_EXPLANATIONS[locale][selectedPart]}</p>
        </section>
      )}
    </div>
  );
}
