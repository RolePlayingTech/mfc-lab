import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getAnodeMaterial,
  getCathodeMaterial,
  getMembraneMaterial,
  resolveAnodeThicknessDomain,
} from '../../data/catalogs/materials.ts';
import { AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET } from '../../data/presets.ts';
import { formatFixedLocale, formatSignedLocale } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import { separatorSchematicThickness } from '../../scene/separatorSchematic.ts';
import { cloneConfig, resolveMembraneSeparator } from '../../simulation/engine.ts';
import type {
  SweepDynamicHorizonDays,
  SweepMode,
  SyncDualCompareResult,
} from '../../simulation/sweeps.ts';
import type {
  InoculumConditionId,
  SavedRun,
  SimulationConfig,
  SimulationSnapshot,
} from '../../simulation/types.ts';
import type { ComputeWorkerController } from '../../worker/useComputeWorker.ts';
import {
  exportProvenanceJson,
  exportPublicationSvg,
  formatSyncDualCompareCsv,
  triggerFileDownload,
} from '../shared/exportUtils.ts';
import { SWEEPS_I18N } from './sweepsI18n.ts';

interface SyncDualReactorCompareProps {
  liveConfig: SimulationConfig;
  runs: SavedRun[];
  compute: ComputeWorkerController;
  t: TranslationDictionary;
  locale: Locale;
}

type DualSourceId =
  | 'live'
  | 'preset_air'
  | 'preset_hcell'
  | 'live_plate_anode'
  | 'live_plain_cathode'
  | `run:${string}`;

function resolveDualCase(
  sourceId: DualSourceId,
  liveConfig: SimulationConfig,
  runs: SavedRun[],
  dict: (typeof SWEEPS_I18N)['en']
): { label: string; config: SimulationConfig } {
  if (sourceId === 'preset_air') {
    return { label: dict.syncDual.sourceAirPreset, config: cloneConfig(AIR_CATHODE_MFC_PRESET) };
  }
  if (sourceId === 'preset_hcell') {
    return { label: dict.syncDual.sourceHCellPreset, config: cloneConfig(DUAL_CHAMBER_HCELL_PRESET) };
  }
  if (sourceId === 'live_plate_anode') {
    const cfg = cloneConfig(liveConfig);
    cfg.anodeMaterialId = 'graphite-plate';
    cfg.customAnodeProfile = null;
    const plateDomain = resolveAnodeThicknessDomain('graphite-plate');
    cfg.anodeThicknessM = plateDomain.referenceThicknessM;
    if (plateDomain.fixedState) {
      cfg.anodeThicknessState = plateDomain.fixedState;
    }
    return { label: dict.syncDual.sourceAltAnode, config: cfg };
  }
  if (sourceId === 'live_plain_cathode') {
    const cfg = cloneConfig(liveConfig);
    cfg.cathodeMaterialId = 'plain-carbon';
    cfg.cathodeAssemblyPresetId = null;
    cfg.catalystLoadingMgPerCm2 = null;
    return { label: dict.syncDual.sourceAltCathode, config: cfg };
  }
  if (sourceId.startsWith('run:')) {
    const runId = sourceId.slice(4);
    const found = runs.find((r) => r.id === runId);
    if (found) {
      return { label: found.name, config: cloneConfig(found.config) };
    }
  }
  return { label: dict.syncDual.sourceCurrentLive, config: cloneConfig(liveConfig) };
}

interface SyncDualSessionCache {
  sourceA: DualSourceId;
  sourceB: DualSourceId;
  mode: SweepMode;
  durationDays: SweepDynamicHorizonDays;
  inoculum: InoculumConditionId;
  result: SyncDualCompareResult | null;
  scrubIndex: number;
}

const syncDualSessionCache: SyncDualSessionCache = {
  sourceA: 'live',
  sourceB: 'preset_hcell',
  mode: 'reference',
  durationDays: 30,
  inoculum: 'fresh',
  result: null,
  scrubIndex: 0,
};

interface MiniTwinSvgProps {
  badge: 'A' | 'B';
  label: string;
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  maxBiofilmUm: number;
  maxCodMgPerL: number;
  t: TranslationDictionary;
  dict: (typeof SWEEPS_I18N)['en'];
  locale: Locale;
}

/**
 * Compact 2D SVG reactor cross-section synchronized to solver snapshot (zero WebGL overhead).
 */
function MiniTwinReactorSvg({
  badge,
  label,
  config,
  snapshot,
  maxBiofilmUm,
  maxCodMgPerL,
  t,
  dict,
  locale,
}: MiniTwinSvgProps) {
  const isAir = config.topology === 'air-cathode-mfc';
  const codMgL = snapshot.state.codKgPerM3 * 1000;
  const codFrac = Math.max(0.08, Math.min(1, codMgL / Math.max(100, maxCodMgPerL)));
  const biofilmPx =
    snapshot.biofilmThicknessUm <= 0.1
      ? 0
      : Math.max(4, Math.min(18, (snapshot.biofilmThicknessUm / Math.max(20, maxBiofilmUm)) * 18));
  const anodeThickPx = Math.max(8, Math.min(26, 8 + ((config.anodeThicknessM ?? 0.0064) / 0.03) * 18));
  const spacingPx = Math.max(36, Math.min(76, 32 + (config.electrodeSpacingM / 0.08) * 44));
  const accentColor = badge === 'A' ? 'var(--slot-a-pill)' : 'var(--slot-b-pill)';
  const anodeMat = getAnodeMaterial(config.anodeMaterialId, config.customAnodeProfile);
  const cathodeMat = getCathodeMaterial(config.cathodeMaterialId);
  const anodeName = t.research.materialLabels.anodes[anodeMat.id]?.name ?? anodeMat.name;
  const cathodeName = t.research.materialLabels.cathodes[cathodeMat.id]?.name ?? cathodeMat.name;
  const l2Profile = config.fidelity === 'L2' ? snapshot.l2Profile : null;

  // Single-resolver separator rendering for BOTH H-Cell and Air-Cathode (AGENTS.md §3)
  const resolvedSep = resolveMembraneSeparator(config);
  const sepMaterial = getMembraneMaterial(config.membraneMaterialId);
  const sepSceneThick = resolvedSep.present
    ? separatorSchematicThickness(resolvedSep.effectiveThicknessM)
    : 0;
  const sepWidthPx = resolvedSep.present ? Math.max(3, Math.min(12, sepSceneThick * 220)) : 0;

  return (
    <div className={`sync-twin-card ${badge === 'A' ? 'sync-twin-card-a' : 'sync-twin-card-b'}`}>
      <div className="sync-twin-header">
        <span style={{ color: accentColor }}>
          {badge}: {label.length > 22 ? `${label.slice(0, 21)}…` : label}
        </span>
        <span className="pill">{config.fidelity}</span>
      </div>
      <svg
        viewBox="0 0 210 124"
        className="sweeps-chart-svg"
        role="img"
        aria-label={`${dict.syncDual.reactorAriaPrefix} ${badge}: ${label}`}
      >
        {/* External circuit wire + voltage badge */}
        <path d="M 46 38 L 46 14 L 164 14 L 164 38" fill="none" stroke={accentColor} strokeWidth="2.2" />
        <rect x="64" y="4" width="82" height="20" rx="4" fill="var(--surface)" stroke={accentColor} strokeWidth="1.2" />
        <text x="105" y="17" textAnchor="middle" fill="var(--text)" fontSize="8.8" fontWeight="700">
          {formatFixedLocale(snapshot.outputs.voltageV * 1000, 0, locale)} {t.units.millivolts} ·{' '}
          {formatFixedLocale(snapshot.powerDensityMWPerM2, 1, locale)}
        </text>

        {/* Reactor vessel */}
        <rect
          x="22"
          y="36"
          width="154"
          height="68"
          rx="6"
          fill="var(--chart-sky)"
          fillOpacity={0.08 + codFrac * 0.22}
          stroke="var(--chart-axis)"
          strokeWidth="1.6"
        />

        {/* Separator / membrane for H-Cell (center) OR Air-Cathode (flush against catalyst face) */}
        {resolvedSep.present && !isAir && (
          <rect
            x={100 - sepWidthPx / 2}
            y="36"
            width={sepWidthPx}
            height="68"
            fill={sepMaterial.color}
            fillOpacity="0.72"
            stroke="#4f46e5"
            strokeWidth="0.9"
            data-testid={`sync-twin-sep-${badge.toLowerCase()}`}
          />
        )}
        {resolvedSep.present && isAir && (
          <rect
            x={162 - sepWidthPx}
            y="46"
            width={sepWidthPx}
            height="48"
            rx="1"
            fill={sepMaterial.color}
            fillOpacity="0.78"
            stroke="#4f46e5"
            strokeWidth="0.8"
            data-testid={`sync-twin-sep-${badge.toLowerCase()}`}
          />
        )}

        {/* Anode electrode */}
        <rect
          x={Math.max(30, 92 - spacingPx * 0.5 - anodeThickPx)}
          y="46"
          width={anodeThickPx}
          height="48"
          rx="2"
          fill="#334155"
          stroke="#64748b"
          strokeWidth="1.2"
        />

        {/* Biofilm thickness layer (proportional on shared maxBiofilmUm scale) */}
        {biofilmPx > 0 && (
          <rect
            x={Math.max(30, 92 - spacingPx * 0.5)}
            y="49"
            width={biofilmPx}
            height="42"
            rx="3"
            fill="#65a30d"
            fillOpacity="0.78"
          />
        )}

        {/* Cathode / GDL */}
        <rect
          x={isAir ? 162 : Math.min(156, 108 + spacingPx * 0.45)}
          y="46"
          width="12"
          height="48"
          rx="2"
          fill="#64748b"
          stroke="#334155"
          strokeWidth="1.2"
        />

        {isAir && (
          <text x="192" y="72" textAnchor="middle" fill="var(--chart-sky)" fontSize="8" fontWeight="700">
            O₂
          </text>
        )}

        {/* L2 indicator */}
        {l2Profile && (
          <text x="26" y="100" fill="var(--chart-teal)" fontSize="7.2" fontWeight="700">
            {dict.syncDual.l2AnoxicShort} {formatFixedLocale(l2Profile.anoxicFraction * 100, 0, locale)}%
          </text>
        )}

        <text x="105" y="117" textAnchor="middle" fill="var(--muted)" fontSize="7.8">
          {t.units.codShort} {formatFixedLocale(codMgL, 0, locale)} {t.units.mgPerL} · δ_b{' '}
          {formatFixedLocale(snapshot.biofilmThicknessUm, 1, locale)} {t.units.micrometers}
        </text>
      </svg>
      <div className="sweeps-audit-meta">
        {anodeName} / {cathodeName}
        {resolvedSep.present ? ` · ${locale === 'pl' ? sepMaterial.namePl : sepMaterial.name}` : ''}
      </div>
    </div>
  );
}

export function SyncDualReactorCompare({
  liveConfig,
  runs,
  compute,
  t,
  locale,
}: SyncDualReactorCompareProps) {
  const dict = SWEEPS_I18N[locale];
  const overlaySvgRef = useRef<SVGSVGElement>(null);

  const [sourceA, setSourceA] = useState<DualSourceId>(() => syncDualSessionCache.sourceA);
  const [sourceB, setSourceB] = useState<DualSourceId>(() => syncDualSessionCache.sourceB);
  const [mode, setMode] = useState<SweepMode>(() => syncDualSessionCache.mode);
  const [durationDays, setDurationDays] = useState<SweepDynamicHorizonDays>(
    () => syncDualSessionCache.durationDays
  );
  const [inoculum, setInoculum] = useState<InoculumConditionId>(() => syncDualSessionCache.inoculum);
  const [result, setResult] = useState<SyncDualCompareResult | null>(
    () => syncDualSessionCache.result
  );
  const [scrubIndex, setScrubIndex] = useState<number>(() => syncDualSessionCache.scrubIndex);

  useEffect(() => {
    syncDualSessionCache.sourceA = sourceA;
    syncDualSessionCache.sourceB = sourceB;
    syncDualSessionCache.mode = mode;
    syncDualSessionCache.durationDays = durationDays;
    syncDualSessionCache.inoculum = inoculum;
    syncDualSessionCache.result = result;
    syncDualSessionCache.scrubIndex = scrubIndex;
  }, [sourceA, sourceB, mode, durationDays, inoculum, result, scrubIndex]);

  const sourceOptions = useMemo(() => {
    const base: Array<{ id: DualSourceId; label: string }> = [
      { id: 'live', label: dict.syncDual.sourceCurrentLive },
      { id: 'preset_air', label: dict.syncDual.sourceAirPreset },
      { id: 'preset_hcell', label: dict.syncDual.sourceHCellPreset },
      { id: 'live_plate_anode', label: dict.syncDual.sourceAltAnode },
      { id: 'live_plain_cathode', label: dict.syncDual.sourceAltCathode },
    ];
    for (const run of runs) {
      base.push({ id: `run:${run.id}`, label: `${dict.syncDual.sourceSavedRunPrefix} ${run.name}` });
    }
    return base;
  }, [dict, runs]);

  const handleRun = () => {
    const caseA = resolveDualCase(sourceA, liveConfig, runs, dict);
    const caseB = resolveDualCase(sourceB, liveConfig, runs, dict);
    compute.runSyncDualCompare(
      { caseA, caseB, mode, durationDays, initialCondition: inoculum },
      (res) => {
        setResult(res);
        setScrubIndex(res.mode === 'dynamic' ? Math.max(0, res.sharedKeyframeDays.length - 1) : 0);
      }
    );
  };

  const handleSwap = () => {
    setSourceA(sourceB);
    setSourceB(sourceA);
  };

  // Resolve synchronized scrubbed snapshot for dynamic mode
  const activeSnapA = useMemo(() => {
    if (!result) return null;
    if (result.mode === 'dynamic') {
      const idx = Math.max(0, Math.min(result.caseA.keyframes.length - 1, scrubIndex));
      return result.caseA.keyframes[idx] ?? result.caseA.snapshot;
    }
    return result.caseA.snapshot;
  }, [result, scrubIndex]);

  const activeSnapB = useMemo(() => {
    if (!result) return null;
    if (result.mode === 'dynamic') {
      const idx = Math.max(0, Math.min(result.caseB.keyframes.length - 1, scrubIndex));
      return result.caseB.keyframes[idx] ?? result.caseB.snapshot;
    }
    return result.caseB.snapshot;
  }, [result, scrubIndex]);

  const activePolA =
    result && result.mode === 'reference'
      ? result.caseA.polarization[Math.min(result.caseA.polarization.length - 1, scrubIndex)] ?? null
      : null;
  const activePolB =
    result && result.mode === 'reference'
      ? result.caseB.polarization[Math.min(result.caseB.polarization.length - 1, scrubIndex)] ?? null
      : null;

  return (
    <div className="panel-stack" data-testid="sync-dual-compare-panel">
      <section className="card">
        <div className="row-between">
          <h3>{dict.syncDual.title}</h3>
          <span className="pill">{dict.common.workerOffloadedTag}</span>
        </div>
        <p className="catalog-note">{dict.syncDual.subtitle}</p>

        <div className="sweeps-form-grid">
          <label className="sweeps-field">
            <span>{dict.syncDual.caseALabel}</span>
            <select value={sourceA} onChange={(e) => setSourceA(e.target.value as DualSourceId)}>
              {sourceOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="sweeps-field">
            <span>{dict.syncDual.caseBLabel}</span>
            <select value={sourceB} onChange={(e) => setSourceB(e.target.value as DualSourceId)}>
              {sourceOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="sweeps-form-grid-3">
          <label className="sweeps-field">
            <span>{dict.common.modeLabel}</span>
            <select value={mode} onChange={(e) => setMode(e.target.value as SweepMode)}>
              <option value="reference">{dict.common.referenceMode}</option>
              <option value="dynamic">{dict.common.dynamicMode}</option>
            </select>
          </label>
          {mode === 'dynamic' && (
            <>
              <label className="sweeps-field">
                <span>{dict.common.horizonDays}</span>
                <select
                  value={durationDays}
                  onChange={(e) => setDurationDays(Number(e.target.value) as SweepDynamicHorizonDays)}
                >
                  <option value={7}>7 {t.experiment.daysUnit}</option>
                  <option value={14}>14 {t.experiment.daysUnit}</option>
                  <option value={30}>30 {t.experiment.daysUnit}</option>
                </select>
              </label>
              <label className="sweeps-field">
                <span>{dict.common.inoculum}</span>
                <select
                  value={inoculum}
                  onChange={(e) => setInoculum(e.target.value as InoculumConditionId)}
                >
                  <option value="fresh">{t.experiment.inoculum.fresh}</option>
                  <option value="partial">{t.experiment.inoculum.partial}</option>
                  <option value="mature">{t.experiment.inoculum.mature}</option>
                </select>
              </label>
            </>
          )}
        </div>

        <div className="sweeps-action-bar">
          <button type="button" className="btn-primary" disabled={compute.busy} onClick={handleRun} data-testid="run-sync-dual-btn">
            {compute.busy ? dict.common.running : dict.common.run}
          </button>
          <button type="button" className="btn-small" onClick={handleSwap}>
            {dict.syncDual.swapButton}
          </button>
          {compute.busy && (
            <button type="button" className="btn-small" onClick={() => compute.cancelJob()}>
              {dict.common.cancel}
            </button>
          )}
        </div>
      </section>

      {result && activeSnapA && activeSnapB && (
        <section className="card card-accent" data-testid="sync-dual-results">
          <div className="sweeps-export-strip" style={{ marginTop: 0 }}>
            <span className="muted" style={{ fontSize: '0.73rem' }}>
              {dict.syncDual.sharedScaleNotice}
            </span>
            <div className="sweeps-export-btns">
              <button
                type="button"
                className="btn-small"
                onClick={() =>
                  exportPublicationSvg(overlaySvgRef.current, 'mfc-lab-sync-dual.svg', {
                    title: `${result.caseA.label} vs ${result.caseB.label}`,
                    subtitle: `${result.mode === 'dynamic' ? `${result.durationDays} d dynamic` : 'Reference polarization'} · shared scale`,
                    provenanceFooter: `MFC Lab · Case A (${result.caseA.config.fidelity}) vs Case B (${result.caseB.config.fidelity})`,
                  })
                }
              >
                {dict.common.exportSvg}
              </button>
              <button
                type="button"
                className="btn-small"
                onClick={() =>
                  triggerFileDownload('mfc-lab-sync-dual.csv', formatSyncDualCompareCsv(result), 'text/csv')
                }
              >
                {dict.common.exportCsv}
              </button>
              <button
                type="button"
                className="btn-small"
                onClick={() => exportProvenanceJson('mfc-lab-sync-dual.json', result)}
              >
                {dict.common.exportJson}
              </button>
            </div>
          </div>

          {/* Synchronized Twin 2D SVG Reactor Cross-Sections */}
          <div className="sync-twin-grid">
            <MiniTwinReactorSvg
              badge="A"
              label={result.caseA.label}
              config={result.caseA.config}
              snapshot={activeSnapA}
              maxBiofilmUm={result.sharedScales.maxBiofilmUm}
              maxCodMgPerL={result.sharedScales.maxCodMgPerL}
              t={t}
              dict={dict}
              locale={locale}
            />
            <MiniTwinReactorSvg
              badge="B"
              label={result.caseB.label}
              config={result.caseB.config}
              snapshot={activeSnapB}
              maxBiofilmUm={result.sharedScales.maxBiofilmUm}
              maxCodMgPerL={result.sharedScales.maxCodMgPerL}
              t={t}
              dict={dict}
              locale={locale}
            />
          </div>

          {/* Synchronized Scrubber */}
          <div className="sync-scrub-card">
            <div className="row-between" style={{ fontSize: '0.75rem' }}>
              <span>
                {result.mode === 'dynamic'
                  ? `${dict.syncDual.scrubDayLabel}: ${t.experiment.events.appliedAtDay} ${formatFixedLocale(result.sharedKeyframeDays[scrubIndex] ?? 0, 0, locale)} / ${result.durationDays} ${t.experiment.daysUnit}`
                  : `${dict.syncDual.scrubLoadLabel}: ${
                      activePolA && Number.isFinite(activePolA.externalResistanceOhm)
                        ? `${formatFixedLocale(activePolA.externalResistanceOhm, 0, locale)} ${t.units.ohms}`
                        : t.parameters.openCircuitToggle
                    }`}
              </span>
              {result.mode === 'reference' && activePolA && activePolB && (
                <span className="muted">
                  A: {formatFixedLocale(activePolA.powerDensityWpm2 * 1000, 1, locale)} · B:{' '}
                  {formatFixedLocale(activePolB.powerDensityWpm2 * 1000, 1, locale)}{' '}
                  {t.units.milliwattsPerM2}
                </span>
              )}
            </div>
            <input
              type="range"
              min={0}
              max={
                result.mode === 'dynamic'
                  ? Math.max(0, result.sharedKeyframeDays.length - 1)
                  : Math.max(
                      0,
                      Math.min(result.caseA.polarization.length, result.caseB.polarization.length) - 1
                    )
              }
              step={1}
              value={scrubIndex}
              onChange={(e) => setScrubIndex(Number(e.target.value))}
              data-testid="sync-dual-scrubber"
            />
          </div>

          {/* Shared-scale Overlay Chart (Polarization in reference mode, Power trajectory in dynamic mode) */}
          <div className="sweeps-chart-wrap">
            {(() => {
              const width = 410;
              const height = 178;
              const padL = 42;
              const padR = 16;
              const padT = 14;
              const padB = 28;
              const plotW = width - padL - padR;
              const plotH = height - padT - padB;
              const maxP = result.sharedScales.maxPowerDensityMWPerM2;

              if (result.mode === 'dynamic' && result.caseA.history.length >= 2) {
                const maxD = result.durationDays ?? 30;
                const toX = (tS: number) => padL + (tS / (maxD * 86400)) * plotW;
                const toY = (pMw: number) => padT + plotH - (pMw / maxP) * plotH;
                const pathA = result.caseA.history
                  .map((h, i) => `${i === 0 ? 'M' : 'L'} ${toX(h.timeS).toFixed(1)} ${toY(h.powerDensityWpm2 * 1000).toFixed(1)}`)
                  .join(' ');
                const pathB = result.caseB.history
                  .map((h, i) => `${i === 0 ? 'M' : 'L'} ${toX(h.timeS).toFixed(1)} ${toY(h.powerDensityWpm2 * 1000).toFixed(1)}`)
                  .join(' ');
                const scrubX = toX((result.sharedKeyframeDays[scrubIndex] ?? 0) * 86400);

                return (
                  <svg
                    ref={overlaySvgRef}
                    viewBox={`0 0 ${width} ${height}`}
                    className="sweeps-chart-svg"
                    role="img"
                    aria-label={dict.syncDual.trajectoryAria}
                  >
                    <line x1={padL} y1={padT + plotH} x2={width - padR} y2={padT + plotH} stroke="var(--chart-axis)" />
                    <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="var(--chart-axis)" />
                    <path d={pathA} fill="none" stroke="var(--slot-a-pill)" strokeWidth="2.2" />
                    <path d={pathB} fill="none" stroke="var(--slot-b-pill)" strokeWidth="2.2" strokeDasharray="5 3" />
                    <line x1={scrubX} y1={padT} x2={scrubX} y2={padT + plotH} stroke="var(--chart-amber)" strokeWidth="1.4" strokeDasharray="2 2" />
                    <text x={padL - 4} y={padT + 4} textAnchor="end" fill="var(--text)" fontSize="8.8">
                      {formatFixedLocale(maxP, 0, locale)}
                    </text>
                    <text x={padL - 4} y={padT + plotH + 3} textAnchor="end" fill="var(--muted)" fontSize="8">
                      {t.units.milliwattsPerM2}
                    </text>
                    <text x={padL + plotW * 0.5} y={height - 6} textAnchor="middle" fill="var(--muted)" fontSize="8.8">
                      {dict.syncDual.timeAxisLegend.replace('{maxD}', String(maxD))}
                    </text>
                  </svg>
                );
              }

              const maxJ = result.sharedScales.maxCurrentDensityApm2;
              const toX = (j: number) => padL + (j / maxJ) * plotW;
              const toY = (pMw: number) => padT + plotH - (pMw / maxP) * plotH;
              const pathA = result.caseA.polarization
                .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(p.currentDensityApm2).toFixed(1)} ${toY(p.powerDensityWpm2 * 1000).toFixed(1)}`)
                .join(' ');
              const pathB = result.caseB.polarization
                .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(p.currentDensityApm2).toFixed(1)} ${toY(p.powerDensityWpm2 * 1000).toFixed(1)}`)
                .join(' ');

              return (
                <svg
                  ref={overlaySvgRef}
                  viewBox={`0 0 ${width} ${height}`}
                  className="sweeps-chart-svg"
                  role="img"
                  aria-label={dict.syncDual.polarizationAria}
                >
                  <line x1={padL} y1={padT + plotH} x2={width - padR} y2={padT + plotH} stroke="var(--chart-axis)" />
                  <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="var(--chart-axis)" />
                  <path d={pathA} fill="none" stroke="var(--slot-a-pill)" strokeWidth="2.2" />
                  <path d={pathB} fill="none" stroke="var(--slot-b-pill)" strokeWidth="2.2" strokeDasharray="5 3" />
                  {activePolA && (
                    <circle
                      cx={toX(activePolA.currentDensityApm2)}
                      cy={toY(activePolA.powerDensityWpm2 * 1000)}
                      r="4.2"
                      fill="var(--slot-a-pill)"
                      stroke="var(--surface)"
                      strokeWidth="1.5"
                    />
                  )}
                  {activePolB && (
                    <circle
                      cx={toX(activePolB.currentDensityApm2)}
                      cy={toY(activePolB.powerDensityWpm2 * 1000)}
                      r="4.2"
                      fill="var(--slot-b-pill)"
                      stroke="var(--surface)"
                      strokeWidth="1.5"
                    />
                  )}
                  <text x={padL - 4} y={padT + 4} textAnchor="end" fill="var(--text)" fontSize="8.8">
                    {formatFixedLocale(maxP, 0, locale)}
                  </text>
                  <text x={padL - 4} y={padT + plotH + 3} textAnchor="end" fill="var(--muted)" fontSize="8">
                    {t.units.milliwattsPerM2}
                  </text>
                  <text x={padL + plotW * 0.5} y={height - 6} textAnchor="middle" fill="var(--muted)" fontSize="8.8">
                    j_a (0 – {formatFixedLocale(maxJ, 2, locale)} {t.units.amperesPerM2}) · {dict.syncDual.lineLegend}
                  </text>
                </svg>
              );
            })()}
          </div>

          {/* KPI Delta Table */}
          <div className="sweeps-table-scroll">
            <table className="sweeps-data-table">
              <thead>
                <tr>
                  <th>{dict.syncDual.deltaSummaryTitle}</th>
                  <th>A</th>
                  <th>B</th>
                  <th>Δ (B−A)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>P/A_a ({t.units.milliwattsPerM2})</td>
                  <td>{formatFixedLocale(result.caseA.snapshot.powerDensityMWPerM2, 1, locale)}</td>
                  <td>{formatFixedLocale(result.caseB.snapshot.powerDensityMWPerM2, 1, locale)}</td>
                  <td className={result.deltas.fixedPowerMWPerM2 >= 0 ? 'delta-pos' : 'delta-neg'}>
                    {formatSignedLocale(result.deltas.fixedPowerMWPerM2, 1, locale)}
                  </td>
                </tr>
                <tr>
                  <td>P_max ({t.units.milliwattsPerM2})</td>
                  <td>{formatFixedLocale(result.caseA.polarizationAnalysis.peakPowerDensityMWpm2, 1, locale)}</td>
                  <td>{formatFixedLocale(result.caseB.polarizationAnalysis.peakPowerDensityMWpm2, 1, locale)}</td>
                  <td className={result.deltas.peakPowerMWPerM2 >= 0 ? 'delta-pos' : 'delta-neg'}>
                    {formatSignedLocale(result.deltas.peakPowerMWPerM2, 1, locale)}
                  </td>
                </tr>
                <tr>
                  <td>V ({t.units.millivolts})</td>
                  <td>{formatFixedLocale(result.caseA.snapshot.outputs.voltageV * 1000, 0, locale)}</td>
                  <td>{formatFixedLocale(result.caseB.snapshot.outputs.voltageV * 1000, 0, locale)}</td>
                  <td>{formatSignedLocale(result.deltas.voltageMv, 0, locale)}</td>
                </tr>
                <tr>
                  <td>R_ohm ({t.units.ohms})</td>
                  <td>{formatFixedLocale(result.caseA.snapshot.outputs.effectiveInternalResistanceOhm, 1, locale)}</td>
                  <td>{formatFixedLocale(result.caseB.snapshot.outputs.effectiveInternalResistanceOhm, 1, locale)}</td>
                  <td>{formatSignedLocale(result.deltas.ohmicOhm, 1, locale)}</td>
                </tr>
                {result.deltas.energyMWh !== null && (
                  <tr>
                    <td>E_cum ({t.units.milliwattHours})</td>
                    <td>{formatFixedLocale(result.caseA.cumulativeEnergyMWh, 2, locale)}</td>
                    <td>{formatFixedLocale(result.caseB.cumulativeEnergyMWh, 2, locale)}</td>
                    <td>{formatSignedLocale(result.deltas.energyMWh, 2, locale)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="catalog-note" style={{ marginTop: 6, marginBottom: 0 }}>
            {dict.syncDual.twinSvgNote}
          </p>
        </section>
      )}
    </div>
  );
}
