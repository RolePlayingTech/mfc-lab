import { MOBILE_COPY } from '../../app/mobileCopy.ts';
import { getAnodeMaterial, resolveCathodeMaterial } from '../../data/catalogs/materials.ts';
import { formatFixedLocale, formatSignedLocale } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import { compareRuns } from '../../simulation/analytics.ts';
import type { SavedRun } from '../../simulation/types.ts';
import { PolarizationChart } from './AnalysisMiniCharts.tsx';
import {
  formatCustomMaterialDisplayName,
  formatCustomRevisionMetadata,
} from './customMaterialDisplay.ts';

interface RunsCompareTabProps {
  runs: SavedRun[];
  slotAId: string | null;
  slotBId: string | null;
  onSaveCurrent: () => void;
  saveDisabled?: boolean;
  onQuickPairCompare: () => void;
  onAssignA: (id: string) => void;
  onAssignB: (id: string) => void;
  onLoadRun: (run: SavedRun) => void;
  onDeleteRun: (id: string) => void;
  t: TranslationDictionary;
  locale?: Locale;
}

function displayCePct(run: SavedRun, locale: Locale): string {
  const val =
    run.snapshot.snapshotKind === 'reference'
      ? run.snapshot.outputs.instantaneousCe
      : run.snapshot.coulombicEfficiency;
  return `${formatFixedLocale(val * 100, 1, locale)}%`;
}

export function RunsCompareTab({
  runs,
  slotAId,
  slotBId,
  onSaveCurrent,
  saveDisabled = false,
  onQuickPairCompare,
  onAssignA,
  onAssignB,
  onLoadRun,
  onDeleteRun,
  t,
  locale = 'en',
}: RunsCompareTabProps) {
  const runA = runs.find((r) => r.id === slotAId) ?? null;
  const runB = runs.find((r) => r.id === slotBId) ?? null;
  const comparison = runA && runB ? compareRuns(runA, runB) : null;
  const ppUnit = locale === 'pl' ? 'p.p.' : 'pp';

  return (
    <div className="panel-stack">
      <section className="card">
        <div className="runs-actions">
          <button
            type="button"
            className="btn-primary"
            disabled={saveDisabled}
            title={saveDisabled ? MOBILE_COPY[locale].stickyKpi.saveWaitingTitle : undefined}
            onClick={onSaveCurrent}
          >
            + {t.research.runs.saveCurrent}
          </button>
          <button
            type="button"
            disabled={saveDisabled}
            title={saveDisabled ? MOBILE_COPY[locale].stickyKpi.saveWaitingTitle : undefined}
            onClick={onQuickPairCompare}
          >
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

          <table className="compare-table" data-testid="pair-compare-table">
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
                  {formatFixedLocale(runA.snapshot.outputs.voltageV * 1000, 0, locale)}{' '}
                  {t.units.millivolts}
                </td>
                <td>
                  {formatFixedLocale(runB.snapshot.outputs.voltageV * 1000, 0, locale)}{' '}
                  {t.units.millivolts}
                </td>
                <td className={comparison.deltaVoltageMv >= 0 ? 'delta-pos' : 'delta-neg'}>
                  {formatSignedLocale(comparison.deltaVoltageMv, 0, locale, t.units.millivolts)}
                </td>
              </tr>
              <tr>
                <td>{t.metrics.currentDensity}</td>
                <td>
                  {formatFixedLocale(runA.snapshot.outputs.currentDensityApm2, 2, locale)}{' '}
                  {t.units.amperesPerM2}
                </td>
                <td>
                  {formatFixedLocale(runB.snapshot.outputs.currentDensityApm2, 2, locale)}{' '}
                  {t.units.amperesPerM2}
                </td>
                <td className={comparison.deltaCurrentDensityApm2 >= 0 ? 'delta-pos' : 'delta-neg'}>
                  {formatSignedLocale(
                    comparison.deltaCurrentDensityApm2,
                    2,
                    locale,
                    t.units.amperesPerM2
                  )}
                </td>
              </tr>
              <tr>
                <td>{t.metrics.powerDensity}</td>
                <td>
                  {formatFixedLocale(runA.snapshot.outputs.powerDensityWpm2 * 1000, 1, locale)}{' '}
                  {t.units.milliwattsPerM2}
                </td>
                <td>
                  {formatFixedLocale(runB.snapshot.outputs.powerDensityWpm2 * 1000, 1, locale)}{' '}
                  {t.units.milliwattsPerM2}
                </td>
                <td className={comparison.deltaPowerDensityMWpm2 >= 0 ? 'delta-pos' : 'delta-neg'}>
                  {formatSignedLocale(
                    comparison.deltaPowerDensityMWpm2,
                    1,
                    locale,
                    t.units.milliwattsPerM2
                  )}
                  {comparison.deltaPowerPct !== null
                    ? ` (${formatSignedLocale(comparison.deltaPowerPct, 0, locale, '%')})`
                    : ''}
                </td>
              </tr>
              <tr>
                <td>{t.metrics.internalResistance}</td>
                <td>
                  {formatFixedLocale(runA.snapshot.outputs.effectiveInternalResistanceOhm, 1, locale)}{' '}
                  {t.units.ohms}
                </td>
                <td>
                  {formatFixedLocale(runB.snapshot.outputs.effectiveInternalResistanceOhm, 1, locale)}{' '}
                  {t.units.ohms}
                </td>
                <td className={comparison.deltaOhmicOhm <= 0 ? 'delta-pos' : 'delta-neg'}>
                  {formatSignedLocale(comparison.deltaOhmicOhm, 1, locale, t.units.ohms)}
                </td>
              </tr>
              <tr>
                <td>{t.metrics.coulombicEfficiency}</td>
                <td>{displayCePct(runA, locale)}</td>
                <td>{displayCePct(runB, locale)}</td>
                <td className={comparison.deltaCePctPoints >= 0 ? 'delta-pos' : 'delta-neg'}>
                  {formatSignedLocale(comparison.deltaCePctPoints, 1, locale, ppUnit)}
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
                locale={locale}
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
              const anode = getAnodeMaterial(
                run.config.anodeMaterialId,
                run.config.customAnodeProfile
              );
              const cathode = resolveCathodeMaterial(run.config);
              const anodeLabel = run.config.customAnodeProfile
                ? formatCustomMaterialDisplayName(run.config.customAnodeProfile.name)
                : (t.research.materialLabels.anodes[anode.id]?.name ?? anode.name);
              const cathodeLabel = run.config.customCathodeProfile
                ? formatCustomMaterialDisplayName(run.config.customCathodeProfile.name)
                : (t.research.materialLabels.cathodes[cathode.id]?.name ?? cathode.name);
              const customRevEntries = [
                ...(run.config.customAnodeProfile
                  ? [
                      `${t.parameters.anodeMaterial}: ${formatCustomRevisionMetadata(run.config.customAnodeProfile, locale)}`,
                    ]
                  : []),
                ...(run.config.customCathodeProfile
                  ? [
                      `${t.parameters.cathodeMaterial}: ${formatCustomRevisionMetadata(run.config.customCathodeProfile, locale)}`,
                    ]
                  : []),
                ...(run.config.customMembraneProfile
                  ? [
                      `${t.parameters.membraneType}: ${formatCustomRevisionMetadata(run.config.customMembraneProfile, locale)}`,
                    ]
                  : []),
              ];
              const isExpRun = run.kind === 'experiment' || (run.history && run.history.length > 1);
              return (
                <div
                  className="run-item"
                  key={run.id}
                  data-testid={`saved-run-item-${run.id}`}
                  data-custom-anode-profile-id={run.config.customAnodeProfile?.profileId ?? undefined}
                  data-custom-anode-revision-id={run.config.customAnodeProfile?.revisionId ?? undefined}
                  data-custom-anode-content-hash={run.config.customAnodeProfile?.contentHash ?? undefined}
                  data-custom-cathode-profile-id={run.config.customCathodeProfile?.profileId ?? undefined}
                  data-custom-cathode-revision-id={run.config.customCathodeProfile?.revisionId ?? undefined}
                  data-custom-cathode-content-hash={run.config.customCathodeProfile?.contentHash ?? undefined}
                  data-custom-membrane-profile-id={run.config.customMembraneProfile?.profileId ?? undefined}
                  data-custom-membrane-revision-id={run.config.customMembraneProfile?.revisionId ?? undefined}
                  data-custom-membrane-content-hash={run.config.customMembraneProfile?.contentHash ?? undefined}
                >
                  <div className="run-item-head">
                    <strong>{run.name}</strong>
                    <span className="pill">
                      {formatFixedLocale(run.snapshot.outputs.powerDensityWpm2 * 1000, 1, locale)}{' '}
                      {t.units.milliwattsPerM2}
                    </span>
                  </div>
                  <div className="run-item-meta">
                    <span className="pill">
                      {isExpRun ? t.research.runs.kindExperiment : t.research.runs.kindReference}
                    </span>{' '}
                    {t.topologies[run.config.topology].shortName} · {anodeLabel} / {cathodeLabel}
                    {isExpRun
                      ? ` · ${formatFixedLocale(run.snapshot.state.timeS / 86400, 1, locale)} ${t.experiment.daysUnit}`
                      : ''}
                  </div>
                  {customRevEntries.length > 0 && (
                    <details
                      className="custom-rev-details"
                      data-testid={`saved-run-rev-details-${run.id}`}
                    >
                      <summary>{t.parameters.customMaterialActions.versionDetailsToggle}</summary>
                      <span>{customRevEntries.join(' · ')}</span>
                    </details>
                  )}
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
