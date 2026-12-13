import { ANODE_MATERIALS, CATHODE_MATERIALS } from '../../data/catalogs/materials.ts';
import type { TranslationDictionary } from '../../i18n/types.ts';
import type {
  MatchedMaterialCompareKind,
  MatchedMaterialCompareResult,
  SimulationConfig,
} from '../../simulation/types.ts';

export type MatchedOverlayAxis = 'none' | MatchedMaterialCompareKind;

interface MatchedMaterialOverlayCardProps {
  config: SimulationConfig;
  axis: MatchedOverlayAxis;
  compareMaterialId: string;
  result: MatchedMaterialCompareResult | null;
  loading: boolean;
  error?: string | null;
  onAxisChange: (nextAxis: MatchedOverlayAxis) => void;
  onCompareMaterialChange: (nextId: string) => void;
  t: TranslationDictionary;
}

function fmtSigned(val: number, digits = 1, unit = ''): string {
  const prefix = val > 0 ? '+' : '';
  const suffix = unit === '%' ? '%' : unit ? ` ${unit}` : '';
  return `${prefix}${val.toFixed(digits)}${suffix}`;
}

function formatOverlayBadgeName(
  materialName: string,
  kind: MatchedMaterialCompareKind,
  loadingMgPerCm2: number | null,
  mgPerCm2Unit: string,
  bareTag: string
): string {
  if (kind !== 'cathode') return materialName;
  const cleanName = materialName.replace(/\s*\([^)]*mg\/cm²\)\s*$/i, '').trim();
  if (loadingMgPerCm2 === null) {
    return `${cleanName} (${bareTag})`;
  }
  return `${cleanName} (${loadingMgPerCm2.toFixed(1)} ${mgPerCm2Unit})`;
}

function fmtResistance(rOhm: number | null, unit: string): string {
  if (rOhm === null || !Number.isFinite(rOhm)) return '—';
  return `${rOhm >= 100 ? rOhm.toFixed(0) : rOhm.toFixed(1)} ${unit}`;
}

export function MatchedMaterialOverlayCard({
  config,
  axis,
  compareMaterialId,
  result,
  loading,
  error,
  onAxisChange,
  onCompareMaterialChange,
  t,
}: MatchedMaterialOverlayCardProps) {
  const mc = t.research.diagnostics.matchedCompare;
  const regimes = t.research.diagnostics.regimes;
  const isL0 = config.fidelity === 'L0';
  const materials = axis === 'anode' ? ANODE_MATERIALS : CATHODE_MATERIALS;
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
              <div className="compare-badges" style={{ marginTop: 7, marginBottom: 6 }}>
                <span className="pill pill-a">
                  {mc.activeBaselineTag}:{' '}
                  {formatOverlayBadgeName(
                    materialLabels[result.sideA.materialId]?.name ?? result.sideA.materialName,
                    result.kind,
                    result.sideA.catalystLoadingMgPerCm2,
                    t.units.mgPerCm2,
                    mc.bareCatalystTag
                  )}
                </span>
                <span className="pill pill-b">
                  {mc.overlayTag}:{' '}
                  {formatOverlayBadgeName(
                    materialLabels[result.sideB.materialId]?.name ?? result.sideB.materialName,
                    result.kind,
                    result.sideB.catalystLoadingMgPerCm2,
                    t.units.mgPerCm2,
                    mc.bareCatalystTag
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
                      {result.sideA.polarizationAnalysis.fixedLoadPowerDensityMWpm2.toFixed(1)}{' '}
                      {t.units.milliwattsPerM2}
                    </td>
                    <td>
                      {result.sideB.polarizationAnalysis.fixedLoadPowerDensityMWpm2.toFixed(1)}{' '}
                      {t.units.milliwattsPerM2}
                    </td>
                    <td className={result.deltaFixedLoadPowerMWpm2 >= 0 ? 'delta-pos' : 'delta-neg'}>
                      {fmtSigned(result.deltaFixedLoadPowerMWpm2, 1)}
                      {result.deltaFixedLoadPowerPct !== null
                        ? ` (${fmtSigned(result.deltaFixedLoadPowerPct, 0, '%')})`
                        : ''}
                    </td>
                  </tr>
                  <tr>
                    <td>{mc.peakPowerRow}</td>
                    <td>
                      {result.sideA.polarizationAnalysis.peakPowerDensityMWpm2.toFixed(1)}{' '}
                      {t.units.milliwattsPerM2}
                    </td>
                    <td>
                      {result.sideB.polarizationAnalysis.peakPowerDensityMWpm2.toFixed(1)}{' '}
                      {t.units.milliwattsPerM2}
                    </td>
                    <td className={result.deltaPeakPowerMWpm2 >= 0 ? 'delta-pos' : 'delta-neg'}>
                      {fmtSigned(result.deltaPeakPowerMWpm2, 1)}
                      {result.deltaPeakPowerPct !== null
                        ? ` (${fmtSigned(result.deltaPeakPowerPct, 0, '%')})`
                        : ''}
                    </td>
                  </tr>
                  <tr>
                    <td>{mc.optimalLoadRow}</td>
                    <td>
                      {fmtResistance(
                        result.sideA.polarizationAnalysis.optimalResistanceOhm,
                        t.units.ohms
                      )}
                    </td>
                    <td>
                      {fmtResistance(
                        result.sideB.polarizationAnalysis.optimalResistanceOhm,
                        t.units.ohms
                      )}
                    </td>
                    <td>
                      {result.deltaOptimalResistanceOhm !== null
                        ? fmtSigned(result.deltaOptimalResistanceOhm, 1, t.units.ohms)
                        : '—'}
                    </td>
                  </tr>
                  <tr>
                    <td>{mc.fixedLoadVoltageRow}</td>
                    <td>
                      {(result.sideA.snapshot.outputs.voltageV * 1000).toFixed(0)}{' '}
                      {t.units.millivolts}
                    </td>
                    <td>
                      {(result.sideB.snapshot.outputs.voltageV * 1000).toFixed(0)}{' '}
                      {t.units.millivolts}
                    </td>
                    <td className={result.deltaFixedLoadVoltageMv >= 0 ? 'delta-pos' : 'delta-neg'}>
                      {fmtSigned(result.deltaFixedLoadVoltageMv, 0, t.units.millivolts)}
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
}
