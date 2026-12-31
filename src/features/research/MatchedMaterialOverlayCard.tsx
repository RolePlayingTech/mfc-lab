import { memo } from 'react';
import type { CustomCathodeProfileRevision } from '../../data/catalogs/customComponents.ts';
import type { CustomAnodeProfileRevision } from '../../data/catalogs/customMaterials.ts';
import {
  ANODE_MATERIALS,
  CATHODE_MATERIALS,
  getCathodesForTopology,
} from '../../data/catalogs/materials.ts';
import { formatFixedLocale, formatSignedLocale } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import type {
  MatchedMaterialCompareKind,
  MatchedMaterialCompareResult,
  PolarizationPeakStatus,
  SimulationConfig,
} from '../../simulation/types.ts';
import { formatCustomMaterialDisplayName } from './customMaterialDisplay.ts';
import { formatResistanceLabel } from './ExternalLoadControl.tsx';

export type MatchedOverlayAxis = 'none' | MatchedMaterialCompareKind;

interface MatchedMaterialOverlayCardProps {
  config: SimulationConfig;
  axis: MatchedOverlayAxis;
  compareMaterialId: string;
  customAnodes?: readonly CustomAnodeProfileRevision[];
  customCathodes?: readonly CustomCathodeProfileRevision[];
  result: MatchedMaterialCompareResult | null;
  loading: boolean;
  error?: string | null;
  onAxisChange: (nextAxis: MatchedOverlayAxis) => void;
  onCompareMaterialChange: (nextId: string) => void;
  t: TranslationDictionary;
  locale?: Locale;
}

function formatOverlayBadgeName(
  materialName: string,
  kind: MatchedMaterialCompareKind,
  loadingMgPerCm2: number | null,
  mgPerCm2Unit: string,
  bareTag: string,
  locale: Locale
): string {
  if (kind !== 'cathode') return materialName;
  const cleanName = materialName.replace(/\s*\([^)]*mg\/cm²\)\s*$/i, '').trim();
  if (loadingMgPerCm2 === null) {
    return `${cleanName} (${bareTag})`;
  }
  return `${cleanName} (${formatFixedLocale(loadingMgPerCm2, 1, locale)} ${mgPerCm2Unit})`;
}

function fmtResistance(
  rOhm: number | null,
  status: PolarizationPeakStatus | undefined,
  unit: string,
  t: TranslationDictionary,
  locale: Locale
): string {
  if (status && status !== 'resolved_interior') {
    return t.research.diagnostics.peakUnresolvedShort;
  }
  return formatResistanceLabel(rOhm, unit, locale);
}

export const MatchedMaterialOverlayCard = memo(function MatchedMaterialOverlayCard({
  config,
  axis,
  compareMaterialId,
  customAnodes = [],
  customCathodes = [],
  result,
  loading,
  error,
  onAxisChange,
  onCompareMaterialChange,
  t,
  locale = 'en',
}: MatchedMaterialOverlayCardProps) {
  const mc = t.research.diagnostics.matchedCompare;
  const regimes = t.research.diagnostics.regimes;
  const isL0 = config.fidelity === 'L0';
  const topologyCathodes = getCathodesForTopology(config.topology);
  const cathodeOptions =
    axis === 'cathode' &&
    !topologyCathodes.some((m) => m.id === compareMaterialId) &&
    CATHODE_MATERIALS.some((m) => m.id === compareMaterialId)
      ? [
          ...topologyCathodes,
          ...CATHODE_MATERIALS.filter((m) => m.id === compareMaterialId),
        ]
      : topologyCathodes;
  const materials = axis === 'anode' ? ANODE_MATERIALS : cathodeOptions;
  const materialLabels =
    axis === 'anode' ? t.research.materialLabels.anodes : t.research.materialLabels.cathodes;

  return (
    <section
      className={`card ${axis !== 'none' && !isL0 ? 'card-compare-active' : ''}`}
      data-testid="matched-material-overlay-card"
    >
      <div className="row-between">
        <h3>{mc.title}</h3>
      </div>
      <p className="catalog-note" style={{ marginTop: 0, marginBottom: 7 }}>
        {isL0 ? mc.l0DisabledNote : mc.subtitle}
      </p>

      <div
        className={`segmented full-width matched-axis-toggle ${isL0 ? 'control-disabled' : ''}`}
        role="group"
        aria-label={mc.axisLabel}
        data-testid="matched-compare-axis-toggle"
      >
        {(['none', 'anode', 'cathode'] as const).map((opt) => {
          const label =
            opt === 'none' ? mc.axisOff : opt === 'anode' ? mc.axisAnode : mc.axisCathode;
          return (
            <button
              key={opt}
              type="button"
              disabled={isL0}
              data-compare-axis={opt}
              className={axis === opt ? 'active' : ''}
              aria-pressed={axis === opt}
              onClick={() => onAxisChange(opt)}
            >
              {label}
            </button>
          );
        })}
      </div>

      {!isL0 && axis !== 'none' && (
        <div className="matched-compare-body">
          <div className="select-field" style={{ marginTop: 7 }}>
            <label htmlFor="select-matched-compare-b">
              {axis === 'anode' ? mc.selectAnodeLabel : mc.selectCathodeLabel}
            </label>
            <select
              id="select-matched-compare-b"
              data-testid="matched-compare-select"
              value={compareMaterialId}
              onChange={(e) => onCompareMaterialChange(e.target.value)}
            >
              {axis === 'anode' && customAnodes.length > 0 && (
                <optgroup label={locale === 'pl' ? 'Własne anody' : 'Custom anodes'}>
                  {customAnodes.map((rev) => (
                    <option key={rev.profileId} value={rev.profileId}>
                      {formatCustomMaterialDisplayName(rev.name)}
                    </option>
                  ))}
                </optgroup>
              )}
              {axis === 'cathode' && customCathodes.length > 0 && (
                <optgroup label={locale === 'pl' ? 'Własne katody' : 'Custom cathodes'}>
                  {customCathodes.map((rev) => (
                    <option key={rev.profileId} value={rev.profileId}>
                      {formatCustomMaterialDisplayName(rev.name)}
                    </option>
                  ))}
                </optgroup>
              )}
              {materials.map((m) => (
                <option key={m.id} value={m.id}>
                  {materialLabels[m.id]?.name ?? m.name}
                </option>
              ))}
            </select>
          </div>

          {loading && !error && <div className="catalog-note">{mc.computingNote}</div>}
          {error && (
            <div className="inline-warn" role="alert">
              {error}
            </div>
          )}

          {result && (
            <>
              {result.strippedOverrides && result.strippedOverrides.length > 0 && (
                <div
                  className="inline-info"
                  style={{ marginTop: 6, marginBottom: 4 }}
                  data-testid="matched-compare-stripped-overrides"
                >
                  {mc.strippedOverridesNotice}{' '}
                  <code>{result.strippedOverrides.join(', ')}</code>
                </div>
              )}

              <div className="compare-badges" style={{ marginTop: 7, marginBottom: 6 }}>
                <span
                  className="pill pill-a"
                  data-custom-revision-id={result.sideA.customRevisionId ?? undefined}
                >
                  {mc.activeBaselineTag}:{' '}
                  {formatOverlayBadgeName(
                    materialLabels[result.sideA.materialId]?.name ?? result.sideA.materialName,
                    result.kind,
                    result.sideA.catalystLoadingMgPerCm2,
                    t.units.mgPerCm2,
                    mc.bareCatalystTag,
                    locale
                  )}
                </span>
                <span
                  className="pill pill-b"
                  data-custom-revision-id={result.sideB.customRevisionId ?? undefined}
                >
                  {mc.overlayTag}:{' '}
                  {formatOverlayBadgeName(
                    materialLabels[result.sideB.materialId]?.name ?? result.sideB.materialName,
                    result.kind,
                    result.sideB.catalystLoadingMgPerCm2,
                    t.units.mgPerCm2,
                    mc.bareCatalystTag,
                    locale
                  )}
                </span>
              </div>

              <table className="compare-table" data-testid="matched-compare-table">
                <thead>
                  <tr>
                    <th>{t.research.runs.metricCol}</th>
                    <th>A</th>
                    <th>B</th>
                    <th>{t.research.runs.deltaCol}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>{mc.fixedLoadPowerRow}</td>
                    <td>
                      {formatFixedLocale(
                        result.sideA.polarizationAnalysis.fixedLoadPowerDensityMWpm2,
                        1,
                        locale
                      )}{' '}
                      {t.units.milliwattsPerM2}
                    </td>
                    <td>
                      {formatFixedLocale(
                        result.sideB.polarizationAnalysis.fixedLoadPowerDensityMWpm2,
                        1,
                        locale
                      )}{' '}
                      {t.units.milliwattsPerM2}
                    </td>
                    <td className={result.deltaFixedLoadPowerMWpm2 >= 0 ? 'delta-pos' : 'delta-neg'}>
                      {formatSignedLocale(result.deltaFixedLoadPowerMWpm2, 1, locale)}
                      {result.deltaFixedLoadPowerPct !== null
                        ? ` (${formatSignedLocale(result.deltaFixedLoadPowerPct, 0, locale, '%')})`
                        : ''}
                    </td>
                  </tr>
                  <tr>
                    <td>{mc.peakPowerRow}</td>
                    <td>
                      {formatFixedLocale(
                        result.sideA.polarizationAnalysis.peakPowerDensityMWpm2,
                        1,
                        locale
                      )}{' '}
                      {t.units.milliwattsPerM2}
                    </td>
                    <td>
                      {formatFixedLocale(
                        result.sideB.polarizationAnalysis.peakPowerDensityMWpm2,
                        1,
                        locale
                      )}{' '}
                      {t.units.milliwattsPerM2}
                    </td>
                    <td className={result.deltaPeakPowerMWpm2 >= 0 ? 'delta-pos' : 'delta-neg'}>
                      {formatSignedLocale(result.deltaPeakPowerMWpm2, 1, locale)}
                      {result.deltaPeakPowerPct !== null
                        ? ` (${formatSignedLocale(result.deltaPeakPowerPct, 0, locale, '%')})`
                        : ''}
                    </td>
                  </tr>
                  <tr>
                    <td>{mc.optimalLoadRow}</td>
                    <td>
                      {fmtResistance(
                        result.sideA.polarizationAnalysis.optimalResistanceOhm,
                        result.sideA.polarizationAnalysis.peakStatus,
                        t.units.ohms,
                        t,
                        locale
                      )}
                    </td>
                    <td>
                      {fmtResistance(
                        result.sideB.polarizationAnalysis.optimalResistanceOhm,
                        result.sideB.polarizationAnalysis.peakStatus,
                        t.units.ohms,
                        t,
                        locale
                      )}
                    </td>
                    <td>
                      {result.deltaOptimalResistanceOhm !== null
                        ? formatSignedLocale(result.deltaOptimalResistanceOhm, 1, locale, t.units.ohms)
                        : '—'}
                    </td>
                  </tr>
                  <tr>
                    <td>{mc.fixedLoadVoltageRow}</td>
                    <td>
                      {formatFixedLocale(result.sideA.snapshot.outputs.voltageV * 1000, 0, locale)}{' '}
                      {t.units.millivolts}
                    </td>
                    <td>
                      {formatFixedLocale(result.sideB.snapshot.outputs.voltageV * 1000, 0, locale)}{' '}
                      {t.units.millivolts}
                    </td>
                    <td className={result.deltaFixedLoadVoltageMv >= 0 ? 'delta-pos' : 'delta-neg'}>
                      {formatSignedLocale(result.deltaFixedLoadVoltageMv, 0, locale, t.units.millivolts)}
                    </td>
                  </tr>
                  <tr>
                    <td>{mc.limitingRegimeRow}</td>
                    <td colSpan={3} className="matched-regime-cell">
                      <strong>A:</strong> {regimes[result.sideA.limitingDiagnosis.primaryMechanism]}
                      <br />
                      <strong>B:</strong> {regimes[result.sideB.limitingDiagnosis.primaryMechanism]}
                    </td>
                  </tr>
                </tbody>
              </table>
            </>
          )}
        </div>
      )}
    </section>
  );
});
