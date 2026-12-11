import { getAnodeMaterial, getCathodeMaterial } from '../../data/catalogs/materials.ts';
import type { TranslationDictionary } from '../../i18n/types.ts';
import { compareRuns } from '../../simulation/analytics.ts';
import type { SavedRun } from '../../simulation/types.ts';
import { PolarizationChart } from './MiniCharts.tsx';

interface RunsCompareTabProps {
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
}

function fmtSigned(val: number, digits = 1, unit = ''): string {
  const prefix = val > 0 ? '+' : '';
  return `${prefix}${val.toFixed(digits)}${unit ? ' ' + unit : ''}`;
}

function displayCePct(run: SavedRun): string {
  const val =
    run.snapshot.snapshotKind === 'reference'
      ? run.snapshot.outputs.instantaneousCe
      : run.snapshot.coulombicEfficiency;
  return `${(val * 100).toFixed(1)}%`;
}

export function RunsCompareTab({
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
}: RunsCompareTabProps) {
  const runA = runs.find((r) => r.id === slotAId) ?? null;
  const runB = runs.find((r) => r.id === slotBId) ?? null;
  const comparison = runA && runB ? compareRuns(runA, runB) : null;

  return (
    <div className="panel-stack">
      <section className="card">
        <div className="runs-actions">
          <button type="button" className="btn-primary" onClick={onSaveCurrent}>
            + {t.research.runs.saveCurrent}
          </button>
          <button type="button" onClick={onQuickPairCompare}>
            ⇄ {t.research.runs.quickPairCompare}
          </button>
        </div>
      </section>

      {runA && runB && comparison && (
        <section className="card card-accent">
          <h3>{t.research.runs.compareTitle}</h3>
          <div className="compare-badges">
            <span className="pill pill-a">A: {runA.name}</span>
            <span className="pill pill-b">B: {runB.name}</span>
          </div>

          <table className="compare-table">
            <thead>
              <tr>
                <th>{t.research.runs.metricCol}</th>
                <th>{t.research.runs.slotA}</th>
                <th>{t.research.runs.slotB}</th>
                <th>{t.research.runs.deltaCol}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>{t.metrics.voltage}</td>
                <td>
                  {(runA.snapshot.outputs.voltageV * 1000).toFixed(0)} {t.units.millivolts}
                </td>
                <td>
                  {(runB.snapshot.outputs.voltageV * 1000).toFixed(0)} {t.units.millivolts}
                </td>
                <td className={comparison.deltaVoltageMv >= 0 ? 'delta-pos' : 'delta-neg'}>
                  {fmtSigned(comparison.deltaVoltageMv, 0, t.units.millivolts)}
                </td>
              </tr>
              <tr>
                <td>{t.metrics.currentDensity}</td>
                <td>
                  {runA.snapshot.outputs.currentDensityApm2.toFixed(2)} {t.units.amperesPerM2}
                </td>
                <td>
                  {runB.snapshot.outputs.currentDensityApm2.toFixed(2)} {t.units.amperesPerM2}
                </td>
                <td className={comparison.deltaCurrentDensityApm2 >= 0 ? 'delta-pos' : 'delta-neg'}>
                  {fmtSigned(comparison.deltaCurrentDensityApm2, 2)}
                </td>
              </tr>
              <tr>
                <td>{t.metrics.powerDensity}</td>
                <td>
                  {(runA.snapshot.outputs.powerDensityWpm2 * 1000).toFixed(1)}{' '}
                  {t.units.milliwattsPerM2}
                </td>
                <td>
                  {(runB.snapshot.outputs.powerDensityWpm2 * 1000).toFixed(1)}{' '}
                  {t.units.milliwattsPerM2}
                </td>
                <td className={comparison.deltaPowerDensityMWpm2 >= 0 ? 'delta-pos' : 'delta-neg'}>
                  {fmtSigned(comparison.deltaPowerDensityMWpm2, 1)}
                  {comparison.deltaPowerPct !== null
                    ? ` (${fmtSigned(comparison.deltaPowerPct, 0, '%')})`
                    : ''}
                </td>
              </tr>
              <tr>
                <td>{t.metrics.internalResistance}</td>
                <td>
                  {runA.snapshot.outputs.effectiveInternalResistanceOhm.toFixed(1)} {t.units.ohms}
                </td>
                <td>
                  {runB.snapshot.outputs.effectiveInternalResistanceOhm.toFixed(1)} {t.units.ohms}
                </td>
                <td className={comparison.deltaOhmicOhm <= 0 ? 'delta-pos' : 'delta-neg'}>
                  {fmtSigned(comparison.deltaOhmicOhm, 1, t.units.ohms)}
                </td>
              </tr>
              <tr>
                <td>{t.metrics.coulombicEfficiency}</td>
                <td>{displayCePct(runA)}</td>
                <td>{displayCePct(runB)}</td>
                <td className={comparison.deltaCePctPoints >= 0 ? 'delta-pos' : 'delta-neg'}>
                  {fmtSigned(comparison.deltaCePctPoints, 1, 'pp')}
                </td>
              </tr>
            </tbody>
          </table>

          {runA.polarization.length > 1 && (
            <div style={{ marginTop: 10 }}>
              <PolarizationChart
                points={runA.polarization}
                comparePoints={runB.polarization.length > 1 ? runB.polarization : undefined}
                compareLabel={t.research.runs.slotB}
                voltageLabel={t.research.runs.voltageRunA}
                powerLabel={t.research.runs.powerRunA}
                t={t}
              />
            </div>
          )}
        </section>
      )}

      <section className="card">
        <h3>
          {t.research.runs.savedRunsTitle} ({runs.length})
        </h3>
        {runs.length === 0 ? (
          <p className="muted">{t.research.runs.emptyRuns}</p>
        ) : (
          <div className="runs-list">
            {runs.map((run) => {
              const anode = getAnodeMaterial(run.config.anodeMaterialId);
              const cathode = getCathodeMaterial(run.config.cathodeMaterialId);
              const isExpRun = run.kind === 'experiment' || (run.history && run.history.length > 1);
              return (
                <div className="run-item" key={run.id}>
                  <div className="run-item-head">
                    <strong>{run.name}</strong>
                    <span className="pill">
                      {(run.snapshot.outputs.powerDensityWpm2 * 1000).toFixed(1)}{' '}
                      {t.units.milliwattsPerM2}
                    </span>
                  </div>
                  <div className="run-item-meta">
                    <span className="pill">
                      {isExpRun ? t.research.runs.kindExperiment : t.research.runs.kindReference}
                    </span>{' '}
                    {t.topologies[run.config.topology].shortName} · {anode.name} / {cathode.name}
                    {isExpRun ? ` · ${(run.snapshot.state.timeS / 86400).toFixed(1)} d` : ''}
                  </div>
                  <div className="run-item-buttons">
                    <button
                      type="button"
                      className={`btn-small ${slotAId === run.id ? 'active-a' : ''}`}
                      aria-pressed={slotAId === run.id}
                      onClick={() => onAssignA(run.id)}
                    >
                      {t.research.runs.assignA}
                    </button>
                    <button
                      type="button"
                      className={`btn-small ${slotBId === run.id ? 'active-b' : ''}`}
                      aria-pressed={slotBId === run.id}
                      onClick={() => onAssignB(run.id)}
                    >
                      {t.research.runs.assignB}
                    </button>
                    <button type="button" className="btn-small" onClick={() => onLoadRun(run)}>
                      {t.research.runs.loadRun}
                    </button>
                    <button
                      type="button"
                      className="btn-small btn-danger-ghost"
                      aria-label={t.research.runs.deleteRun}
                      title={t.research.runs.deleteRun}
                      onClick={() => onDeleteRun(run.id)}
                    >
                      ×
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="card">
        <p className="attribution-note">{t.research.runs.attributionNote}</p>
      </section>
    </div>
  );
}
