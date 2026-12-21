import { useEffect, useMemo, useRef } from 'react';
import {
  resolveAnodeThickness,
  resolveAnodeThicknessDomain,
} from '../../data/catalogs/materials.ts';
import { getMicrobe } from '../../data/catalogs/microbes.ts';
import type { Locale } from '../../i18n/types.ts';
import {
  type ActiveL2FieldKey,
  buildColormapCssGradient,
  extractL2FieldMeta,
} from '../../scene/overlays/l2Colormaps.ts';
import { formatLocaleFixed } from '../../scene/sceneCopy.ts';
import type { L2FieldKey, StudioTheme } from '../../scene/types.ts';
import type {
  HistoryPoint,
  LimitingMechanismDiagnosis,
  ReactorTopology,
  SimulationConfig,
  SimulationSnapshot,
  SubstrateType,
} from '../../simulation/types.ts';
import type { ExperimentDomainState, ReferenceStatus } from '../../worker/protocol.ts';
import {
  SHOWCASE_CHAPTERS,
  SHOWCASE_L2_MATERIALS,
  SHOWCASE_MICROBE_PRESETS,
  SHOWCASE_UI,
  type ShowcaseChapterDef,
  type ShowcaseChapterId,
} from './ShowcaseChapters.ts';

export interface ShowcaseHudProps {
  chapter: ShowcaseChapterDef;
  chapterIndex: number;
  locale: Locale;
  studioTheme: StudioTheme;
  use2D: boolean;
  /** Optional eco/software blur reduction flag */
  lowBlur?: boolean;
  cleanMode: boolean;
  autoLoop: boolean;
  /** Deprecated optional progress prop retained for backwards compatibility (progress is CSS-animated) */
  autoLoopProgress?: number;
  isFullscreen: boolean;
  anatomyView: 'exploded' | 'cutaway';
  activeL2Field: Exclude<L2FieldKey, 'off'>;
  /** Atomic resolved config paired strictly with `snapshot` (Issue #37) */
  config: SimulationConfig;
  /** Live requested config for responsive control positions while worker solves */
  requestedConfig?: SimulationConfig;
  snapshot: SimulationSnapshot;
  limitingDiagnosis: LimitingMechanismDiagnosis;
  optimalResistanceOhm: number | null;
  experiment: ExperimentDomainState;
  /** Explicit atomic sync status for pending/error disclosure (Issue #37) */
  syncStatus?: ReferenceStatus;
  syncError?: string | null;
  needsWorkerRestart?: boolean;
  onRetrySync?: () => void;
  /** Non-destructive Band 2 preservation indicator when entering Ch 6 with an active Lab run */
  band2PreservedNotice?: boolean;
  /** True when Ch 6 demo snapshot will automatically restore user's Band 2 run on exit */
  band2DemoRestorePending?: boolean;
  onSelectChapter: (index: number) => void;
  onPrevChapter: () => void;
  onNextChapter: () => void;
  onToggleCleanMode: () => void;
  onToggleAutoLoop: () => void;
  onToggleFullscreen: () => void;
  onToggleTheme: (theme: StudioTheme) => void;
  onChangeLocale: (locale: Locale) => void;
  onExit: () => void;
  onAnatomyViewChange: (view: 'exploded' | 'cutaway') => void;
  onTopologyChange: (topology: ReactorTopology) => void;
  onSelectMicrobePreset: (microbeId: string, substrate: SubstrateType) => void;
  onExternalResistanceChange: (ohm: number) => void;
  onMatchOptimalResistance: () => void;
  onToggleOcv: () => void;
  onL2FieldChange: (field: Exclude<L2FieldKey, 'off'>) => void;
  onAnodeThicknessMmChange: (mm: number) => void;
  onSelectAnodeMaterial: (materialId: 'carbon-felt' | 'graphite-brush' | 'carbon-cloth') => void;
  onTimelapsePlayPause: () => void;
  onTimelapseRestart: () => void;
  onTimelapseSeekDay: (day: number) => void;
  onTimelapseSpeedChange: (multiplier: number) => void;
}

const L2_FIELDS: readonly Exclude<L2FieldKey, 'off'>[] = [
  'substrate',
  'oxygen',
  'current',
  'phi_s',
  'phi_l',
];

function buildPolyline(
  points: readonly HistoryPoint[],
  durationS: number,
  getValue: (p: HistoryPoint) => number,
  maxVal: number,
  w: number,
  h: number,
  padX: number,
  padY: number
): string {
  if (points.length === 0) return '';
  const safeMax = Math.max(maxVal, 1e-6);
  const innerW = w - padX * 2;
  const innerH = h - padY * 2;
  const coords = points.map((pt) => {
    const x = padX + Math.min(1, Math.max(0, pt.timeS / Math.max(durationS, 1))) * innerW;
    const norm = Math.min(1, Math.max(0, getValue(pt) / safeMax));
    const y = padY + (1 - norm) * innerH;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return coords.join(' ');
}

function TimelapseSparkline({
  history,
  durationDays,
  initialCodKgPerM3,
  locale,
}: {
  history: readonly HistoryPoint[];
  durationDays: number;
  initialCodKgPerM3: number;
  locale: Locale;
}) {
  const ui = SHOWCASE_UI[locale];
  const w = 304;
  const h = 84;
  const padX = 6;
  const padY = 8;
  const durationS = durationDays * 86400;

  const { vLine, bioLine, codLine, maxV, maxBio } = useMemo(() => {
    let peakV = 0.65;
    let peakBio = 60;
    for (const p of history) {
      if (p.voltageV > peakV) peakV = p.voltageV;
      if (p.biofilmThicknessUm > peakBio) peakBio = p.biofilmThicknessUm;
    }
    const maxCod = Math.max(initialCodKgPerM3, 0.5);
    return {
      vLine: buildPolyline(history, durationS, (p) => p.voltageV, peakV * 1.08, w, h, padX, padY),
      bioLine: buildPolyline(
        history,
        durationS,
        (p) => p.biofilmThicknessUm,
        peakBio * 1.1,
        w,
        h,
        padX,
        padY
      ),
      codLine: buildPolyline(history, durationS, (p) => p.codKgPerM3, maxCod, w, h, padX, padY),
      maxV: peakV,
      maxBio: peakBio,
    };
  }, [history, durationS, initialCodKgPerM3]);

  return (
    <div className="sc-sparkline-box" data-testid="showcase-timelapse-sparkline">
      <div className="sc-sparkline-legend">
        <span className="sc-spark-item spark-v">
          <i /> {ui.timelapseSparkVoltage} ({formatLocaleFixed(maxV * 1000, 0, locale)} mV)
        </span>
        <span className="sc-spark-item spark-bio">
          <i /> {ui.timelapseSparkBiofilm} ({formatLocaleFixed(maxBio, 0, locale)} µm)
        </span>
        <span className="sc-spark-item spark-cod">
          <i /> {ui.timelapseSparkCod}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="sc-sparkline-svg"
        role="img"
        aria-label={ui.ariaSparkline}
      >
        <line x1={padX} y1={h - padY} x2={w - padX} y2={h - padY} className="sc-spark-axis" />
        <line x1={padX} y1={h * 0.5} x2={w - padX} y2={h * 0.5} className="sc-spark-grid" />
        {codLine && <polyline points={codLine} className="sc-spark-path path-cod" />}
        {bioLine && <polyline points={bioLine} className="sc-spark-path path-bio" />}
        {vLine && <polyline points={vLine} className="sc-spark-path path-v" />}
      </svg>
    </div>
  );
}

export function ShowcaseHud({
  chapter,
  chapterIndex,
  locale,
  studioTheme,
  use2D,
  lowBlur = false,
  cleanMode,
  autoLoop,
  isFullscreen,
  anatomyView,
  activeL2Field,
  config,
  requestedConfig,
  snapshot,
  limitingDiagnosis,
  optimalResistanceOhm,
  experiment,
  syncStatus = 'ready',
  syncError = null,
  needsWorkerRestart = false,
  onRetrySync,
  band2PreservedNotice = false,
  band2DemoRestorePending = false,
  onSelectChapter,
  onPrevChapter,
  onNextChapter,
  onToggleCleanMode,
  onToggleAutoLoop,
  onToggleFullscreen,
  onToggleTheme,
  onChangeLocale,
  onExit,
  onAnatomyViewChange,
  onTopologyChange,
  onSelectMicrobePreset,
  onExternalResistanceChange,
  onMatchOptimalResistance,
  onToggleOcv,
  onL2FieldChange,
  onAnodeThicknessMmChange,
  onSelectAnodeMaterial,
  onTimelapsePlayPause,
  onTimelapseRestart,
  onTimelapseSeekDay,
  onTimelapseSpeedChange,
}: ShowcaseHudProps) {
  const ui = SHOWCASE_UI[locale];
  const copy = chapter.copy[locale];
  const chapterId: ShowcaseChapterId = chapter.id;
  const activeStepBtnRef = useRef<HTMLButtonElement>(null);

  // Keep active chapter pill cleanly scrolled into view on narrow mobile screens
  useEffect(() => {
    activeStepBtnRef.current?.scrollIntoView({
      behavior: 'smooth',
      inline: 'nearest',
      block: 'nearest',
    });
  }, [chapterIndex]);

  const controlConfig = requestedConfig ?? config;
  const isOcv = !Number.isFinite(controlConfig.externalResistanceOhm);
  const rExtSliderVal = isOcv
    ? 1500
    : Math.min(1500, Math.max(10, Math.round(controlConfig.externalResistanceOhm)));

  const controlThicknessDomain = resolveAnodeThicknessDomain(
    controlConfig.anodeMaterialId,
    controlConfig.customAnodeProfile
  );
  const controlResolvedThickness = resolveAnodeThickness(controlConfig);
  const resolvedThickness = resolveAnodeThickness(config);
  const isAdjustablePorousAnode =
    controlThicknessDomain.adjustable && controlThicknessDomain.adjustableRangeM !== null;
  const ch5SliderMinMm =
    controlThicknessDomain.adjustableRangeM !== null
      ? Number((controlThicknessDomain.adjustableRangeM[0] * 1000).toFixed(2))
      : Number((controlThicknessDomain.referenceThicknessM * 1000).toFixed(2));
  const ch5SliderMaxMm =
    controlThicknessDomain.adjustableRangeM !== null
      ? Number((controlThicknessDomain.adjustableRangeM[1] * 1000).toFixed(2))
      : Number((controlThicknessDomain.referenceThicknessM * 1000).toFixed(2));
  const controlThicknessMm = controlResolvedThickness.effectiveThicknessM * 1000;
  const resolvedThicknessMm = resolvedThickness.effectiveThicknessM * 1000;

  const activeMicrobe = getMicrobe(config.microbeId);
  const l2Meta = useMemo(() => {
    if (config.fidelity !== 'L2' || !snapshot.l2Profile) return null;
    return extractL2FieldMeta(snapshot.l2Profile, activeL2Field as ActiveL2FieldKey, locale);
  }, [config.fidelity, snapshot.l2Profile, activeL2Field, locale]);

  const losses = snapshot.outputs.lossBreakdown;
  const revV = Math.max(losses.reversibleVoltageV, 1e-4);
  const pctTerm = Math.max(0, Math.min(100, (losses.terminalVoltageV / revV) * 100));
  const pctAnode = Math.max(0, Math.min(100, (losses.anodeActivationLossV / revV) * 100));
  const pctOhmic = Math.max(0, Math.min(100, (losses.ohmicLossV / revV) * 100));
  const pctCatAct = Math.max(0, Math.min(100, (losses.cathodeActivationLossV / revV) * 100));
  const pctConc = Math.max(0, Math.min(100, (losses.concentrationLossV / revV) * 100));

  const expDays = experiment.snapshot.state.timeS / 86400;
  const displaySnap = chapterId === 'timelapse' ? experiment.snapshot : snapshot;
  const cePct = displaySnap.outputs.instantaneousCe * 100;

  if (cleanMode) {
    return (
      <div className="sc-clean-restore-wrap" data-testid="showcase-clean-overlay">
        <button
          type="button"
          className="sc-glass-btn sc-restore-btn"
          data-testid="showcase-restore-hud-btn"
          onClick={onToggleCleanMode}
        >
          {ui.restoreHud}
        </button>
      </div>
    );
  }

  return (
    <div
      className={`sc-hud-layer ${lowBlur ? 'is-low-blur' : ''}`}
      data-testid="showcase-hud"
      data-sync-status={syncStatus}
    >
      {/* Top Flex Stack: Header Bar + Non-Overlapping Centered Honesty Banner */}
      <div className="sc-top-stack">
        <header className="sc-topbar">
          <div className="sc-topbar-left">
            <span className="sc-wordmark">{ui.wordmark}</span>
            <span className="sc-chapter-counter">
              0{chapterIndex + 1} / 0{SHOWCASE_CHAPTERS.length}
            </span>
            <span className={`sc-fidelity-pill fid-${config.fidelity}`}>
              {ui.fidelityLabels[config.fidelity]}
            </span>
          </div>

          <div className="sc-topbar-actions">
            <button
              type="button"
              className={`sc-glass-btn ${autoLoop ? 'is-active' : ''}`}
              data-testid="showcase-autoloop-btn"
              aria-pressed={autoLoop}
              title={ui.autoLoopTitle}
              onClick={onToggleAutoLoop}
            >
              <span>{autoLoop ? '❚❚' : '↻'}</span>
              <span>{ui.autoLoop}</span>
              {autoLoop && (
                <span key={chapterIndex} className="sc-autoloop-bar is-running" />
              )}
            </button>

            <button
              type="button"
              className="sc-glass-btn"
              data-testid="showcase-clean-btn"
              title={`${ui.cleanProjection} (H)`}
              onClick={onToggleCleanMode}
            >
              {ui.cleanProjection} <kbd>H</kbd>
            </button>

            <button
              type="button"
              className="sc-glass-btn sc-icon-only-sm"
              data-testid="showcase-fullscreen-btn"
              aria-label={isFullscreen ? ui.exitFullscreen : ui.fullscreen}
              title={`${isFullscreen ? ui.exitFullscreen : ui.fullscreen} (F)`}
              onClick={onToggleFullscreen}
            >
              {isFullscreen ? '⤡' : '⤢'}
            </button>

            <div className="sc-seg-group" role="group" aria-label={ui.ariaThemeGroup}>
              <button
                type="button"
                className={studioTheme === 'light' ? 'active' : ''}
                aria-pressed={studioTheme === 'light'}
                aria-label={ui.lightTheme}
                title={ui.lightTheme}
                onClick={() => onToggleTheme('light')}
              >
                ☀
              </button>
              <button
                type="button"
                className={studioTheme === 'dark' ? 'active' : ''}
                aria-pressed={studioTheme === 'dark'}
                aria-label={ui.darkTheme}
                title={ui.darkTheme}
                onClick={() => onToggleTheme('dark')}
              >
                ☾
              </button>
            </div>

            <div className="sc-seg-group" role="group" aria-label={ui.ariaLanguageGroup}>
              <button
                type="button"
                className={locale === 'pl' ? 'active' : ''}
                aria-pressed={locale === 'pl'}
                onClick={() => onChangeLocale('pl')}
              >
                PL
              </button>
              <button
                type="button"
                className={locale === 'en' ? 'active' : ''}
                aria-pressed={locale === 'en'}
                onClick={() => onChangeLocale('en')}
              >
                EN
              </button>
            </div>

            <button
              type="button"
              className="sc-glass-btn sc-exit-btn"
              data-testid="showcase-exit-btn"
              title={ui.exitTitle}
              onClick={onExit}
            >
              {ui.exitToLab} <kbd>Esc</kbd>
            </button>
          </div>
        </header>

        {/* Centered Scientific Honesty Banner in Normal Flex Flow (ZERO collision on mobile!) */}
        {chapterId === 'micro-eet' && (
          <div className="sc-honesty-slot">
            <div
              className="sc-honesty-banner is-schematic"
              data-testid="showcase-micro-honesty-badge"
            >
              <span className="sc-honesty-dot" aria-hidden="true" />
              <span>{ui.microHonestyBadge}</span>
            </div>
          </div>
        )}
        {chapterId === 'porous-l2' && (
          <div className="sc-honesty-slot">
            <div className="sc-honesty-banner is-l2" data-testid="showcase-l2-honesty-badge">
              <span className="sc-honesty-dot" aria-hidden="true" />
              <span>{ui.l2HonestyBadge}</span>
            </div>
          </div>
        )}

        {/* Graceful 2D Mode Notice when WebGL2 is unavailable */}
        {use2D && (
          <div className="sc-2d-notice" role="status" data-testid="showcase-2d-notice">
            <strong>{ui.fallback2dBanner}</strong>
            <span>{ui.fallback2dSubtext}</span>
          </div>
        )}

        {/* Explicit Atomic Scene Pending/Error Status Banner (Issue #37) */}
        {syncStatus === 'updating' && (
          <div className="sc-honesty-slot">
            <div
              className="sc-honesty-banner sc-sync-banner is-updating"
              role="status"
              aria-live="polite"
              data-testid="showcase-sync-status"
            >
              <span className="sc-honesty-dot" aria-hidden="true" />
              <span>{ui.syncUpdatingBadge}</span>
            </div>
          </div>
        )}
        {syncStatus === 'error' && (
          <div className="sc-honesty-slot">
            <div
              className="sc-honesty-banner sc-sync-banner is-error"
              role="alert"
              data-testid="showcase-sync-error"
              title={syncError ?? ui.syncErrorBadge}
            >
              <span className="sc-honesty-dot" aria-hidden="true" />
              <span>{ui.syncErrorBadge}</span>
              {onRetrySync && (
                <button
                  type="button"
                  className="sc-action-chip sc-sync-retry-btn"
                  data-testid="showcase-sync-retry-btn"
                  onClick={onRetrySync}
                >
                  {needsWorkerRestart ? ui.syncRestartBtn : ui.syncRetryBtn}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Left Floating Story & Interactive Controls Card */}
      <aside
        className="sc-story-card"
        data-testid="showcase-story-card"
        data-chapter-id={chapterId}
      >
        <div className="sc-kicker">{copy.kicker}</div>
        <h1 className="sc-title">{copy.title}</h1>
        <p className="sc-summary">{copy.summary}</p>
        <p className="sc-insight">{copy.insight}</p>

        {/* Live Authoritative Solver KPI Strip */}
        <div className="sc-kpi-grid" data-testid="showcase-kpi-strip">
          <div className="sc-kpi-cell">
            <span>{ui.kpiVoltage}</span>
            <strong>{formatLocaleFixed(displaySnap.outputs.voltageV * 1000, 0, locale)} mV</strong>
          </div>
          <div className="sc-kpi-cell">
            <span>{ui.kpiPower}</span>
            <strong>{formatLocaleFixed(displaySnap.powerDensityMWPerM2, 0, locale)} mW/m²</strong>
          </div>
          <div className="sc-kpi-cell">
            <span>{ui.kpiCe}</span>
            <strong>{formatLocaleFixed(cePct, 1, locale)}%</strong>
          </div>
          <div className="sc-kpi-cell">
            <span>{ui.kpiCurrent}</span>
            <strong>{formatLocaleFixed(displaySnap.outputs.currentA * 1000, 2, locale)} mA</strong>
          </div>
        </div>

        {/* Chapter 2: Exploded/Cutaway + Air-Cathode <-> H-Cell Switcher */}
        {chapterId === 'anatomy' && (
          <div className="sc-chapter-controls" data-testid="showcase-ch2-controls">
            <div className="sc-control-row">
              <div className="sc-pill-switch" role="group" aria-label={ui.ariaAnatomyMode}>
                <button
                  type="button"
                  className={anatomyView === 'exploded' ? 'active' : ''}
                  aria-pressed={anatomyView === 'exploded'}
                  data-testid="showcase-anatomy-exploded"
                  onClick={() => onAnatomyViewChange('exploded')}
                >
                  {ui.anatomyExploded}
                </button>
                <button
                  type="button"
                  className={anatomyView === 'cutaway' ? 'active' : ''}
                  aria-pressed={anatomyView === 'cutaway'}
                  data-testid="showcase-anatomy-cutaway"
                  onClick={() => onAnatomyViewChange('cutaway')}
                >
                  {ui.anatomyCutaway}
                </button>
              </div>

              <div className="sc-pill-switch" role="group" aria-label={ui.ariaReactorTopology}>
                <button
                  type="button"
                  className={controlConfig.topology === 'air-cathode-mfc' ? 'active' : ''}
                  aria-pressed={controlConfig.topology === 'air-cathode-mfc'}
                  data-testid="showcase-topo-air"
                  onClick={() => onTopologyChange('air-cathode-mfc')}
                >
                  {ui.anatomyAirCathode}
                </button>
                <button
                  type="button"
                  className={controlConfig.topology === 'dual-chamber-hcell' ? 'active' : ''}
                  aria-pressed={controlConfig.topology === 'dual-chamber-hcell'}
                  data-testid="showcase-topo-hcell"
                  onClick={() => onTopologyChange('dual-chamber-hcell')}
                >
                  {ui.anatomyHCell}
                </button>
              </div>
            </div>

            <div className="sc-parts-list-box">
              <div className="sc-mini-label">
                {ui.anatomyPartsTitle} · L_a{' '}
                {formatLocaleFixed(
                  resolvedThicknessMm,
                  resolvedThicknessMm < 1 ? 2 : 1,
                  locale
                )}{' '}
                mm · d {formatLocaleFixed(config.electrodeSpacingM * 100, 1, locale)} cm
              </div>
              <ul className="sc-parts-list">
                {(config.topology === 'air-cathode-mfc'
                  ? ui.anatomyPartsAir
                  : ui.anatomyPartsHCell
                ).map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {/* Chapter 3: Microbe EET Mechanism Switcher */}
        {chapterId === 'micro-eet' && (
          <div className="sc-chapter-controls" data-testid="showcase-ch3-controls">
            <div className="sc-microbe-grid">
              {SHOWCASE_MICROBE_PRESETS.map((preset) => {
                const isSelected = controlConfig.microbeId === preset.microbeId;
                return (
                  <button
                    key={preset.microbeId}
                    type="button"
                    className={`sc-microbe-chip ${isSelected ? 'active' : ''}`}
                    aria-pressed={isSelected}
                    data-testid={`showcase-microbe-${preset.visualKind}`}
                    onClick={() =>
                      onSelectMicrobePreset(preset.microbeId, preset.recommendedSubstrate)
                    }
                  >
                    <strong>{preset.shortName}</strong>
                    <span>{preset.mechanismLabel[locale]}</span>
                  </button>
                );
              })}
            </div>
            <div className="sc-micro-meta-row">
              <span>
                <strong>{activeMicrobe.scientificName}</strong> · {ui.microSubstrateTag}:{' '}
                {ui.substrateLabels[config.substrateType]} · {ui.microCompatLabel}:{' '}
                {formatLocaleFixed(snapshot.substrateCompatibilityFactor * 100, 0, locale)}%
              </span>
              <span className="sc-micro-note">{ui.microScaleNote}</span>
            </div>
          </div>
        )}

        {/* Chapter 4: Interactive External Load R_ext Slider + R_opt Quick-Match + Loss Ledger */}
        {chapterId === 'losses' && (
          <div className="sc-chapter-controls" data-testid="showcase-ch4-controls">
            <div className="sc-slider-header">
              <label htmlFor="sc-rext-slider">{ui.lossesLoadLabel}</label>
              <strong data-testid="showcase-rext-readout">
                {isOcv ? '∞ Ω (OCV)' : `${Math.round(controlConfig.externalResistanceOhm)} Ω`}
              </strong>
            </div>
            <input
              id="sc-rext-slider"
              data-testid="showcase-rext-slider"
              type="range"
              min={10}
              max={1500}
              step={5}
              disabled={isOcv}
              value={rExtSliderVal}
              onChange={(e) => onExternalResistanceChange(Number(e.target.value))}
            />
            <div className="sc-control-row">
              <button
                type="button"
                className="sc-action-chip is-primary"
                data-testid="showcase-match-ropt-btn"
                disabled={optimalResistanceOhm === null}
                onClick={onMatchOptimalResistance}
              >
                {ui.lossesMatchOpt}
                {optimalResistanceOhm !== null ? ` (${Math.round(optimalResistanceOhm)} Ω)` : ''}
              </button>
              <button
                type="button"
                className={`sc-action-chip ${isOcv ? 'is-active' : ''}`}
                aria-pressed={isOcv}
                onClick={onToggleOcv}
              >
                {ui.lossesOcv}
              </button>
            </div>

            <div className="sc-loss-bar-block">
              <div className="sc-slider-header">
                <span>{ui.lossesBudgetTitle}</span>
                <span>E_emf {formatLocaleFixed(losses.reversibleVoltageV * 1000, 0, locale)} mV</span>
              </div>
              <div className="sc-stacked-bar" role="presentation">
                <span className="seg-term" style={{ width: `${pctTerm}%` }} />
                <span className="seg-anode" style={{ width: `${pctAnode}%` }} />
                <span className="seg-ohmic" style={{ width: `${pctOhmic}%` }} />
                <span className="seg-cathode" style={{ width: `${pctCatAct + pctConc}%` }} />
              </div>
              {/* Explicit Inline Color Legend Labels for Stacked Voltage Bar */}
              <div className="sc-stacked-legend" data-testid="showcase-loss-bar-legend">
                <span className="sc-seg-legend-item seg-term">
                  <i aria-hidden="true" /> {ui.lossesSegTerm}{' '}
                  <strong>{formatLocaleFixed(losses.terminalVoltageV * 1000, 0, locale)}</strong>
                </span>
                <span className="sc-seg-legend-item seg-anode">
                  <i aria-hidden="true" /> {ui.lossesSegAnode}{' '}
                  <strong>{formatLocaleFixed(losses.anodeActivationLossV * 1000, 0, locale)}</strong>
                </span>
                <span className="sc-seg-legend-item seg-ohmic">
                  <i aria-hidden="true" /> {ui.lossesSegOhmic}{' '}
                  <strong>{formatLocaleFixed(losses.ohmicLossV * 1000, 0, locale)}</strong>
                </span>
                <span className="sc-seg-legend-item seg-cathode">
                  <i aria-hidden="true" /> {ui.lossesSegCathode}{' '}
                  <strong>
                    {formatLocaleFixed(
                      (losses.cathodeActivationLossV + losses.concentrationLossV) * 1000,
                      0,
                      locale
                    )}
                  </strong>
                </span>
              </div>
              <div className="sc-regime-pill" data-testid="showcase-limiting-regime">
                <span>{ui.lossesLimitingLabel}:</span>{' '}
                <strong>{ui.regimeLabels[limitingDiagnosis.primaryMechanism]}</strong>
              </div>
            </div>
          </div>
        )}

        {/* Chapter 5: Live L2 1D Field Selector + Thickness Slider + Material Compare */}
        {chapterId === 'porous-l2' && (
          <div className="sc-chapter-controls" data-testid="showcase-ch5-controls">
            <div className="sc-l2-field-row" role="group" aria-label={ui.ariaL2FieldGroup}>
              {L2_FIELDS.map((fk) => (
                <button
                  key={fk}
                  type="button"
                  className={`sc-field-pill ${activeL2Field === fk ? 'active' : ''}`}
                  aria-pressed={activeL2Field === fk}
                  data-testid={`showcase-l2-field-${fk}`}
                  onClick={() => onL2FieldChange(fk)}
                >
                  {ui.l2FieldLabels[fk]}
                </button>
              ))}
            </div>

            {l2Meta && (
              <div className="sc-l2-colorbar-box">
                <div
                  className="sc-l2-bar"
                  style={{ background: buildColormapCssGradient(l2Meta.key) }}
                />
                <div className="sc-l2-scale">
                  <span>{l2Meta.formatValue(l2Meta.min)}</span>
                  <span>
                    {locale === 'pl' ? l2Meta.titlePl : l2Meta.titleEn} [{l2Meta.unit}]
                  </span>
                  <span>{l2Meta.formatValue(l2Meta.max)}</span>
                </div>
                <div className="sc-l2-axis">
                  <span>{ui.l2CollectorSide}</span>
                  <span>
                    {ui.l2AnolyteSide} (
                    {formatLocaleFixed(resolvedThicknessMm, resolvedThicknessMm < 1 ? 2 : 1, locale)}{' '}
                    mm)
                  </span>
                </div>
              </div>
            )}

            {isAdjustablePorousAnode ? (
              <>
                <div className="sc-slider-header">
                  <label htmlFor="sc-thickness-slider">{ui.l2ThicknessLabel}</label>
                  <strong data-testid="showcase-thickness-readout">
                    {formatLocaleFixed(
                      controlThicknessMm,
                      controlThicknessMm < 1 ? 2 : 1,
                      locale
                    )}{' '}
                    mm
                  </strong>
                </div>
                <input
                  id="sc-thickness-slider"
                  data-testid="showcase-thickness-slider"
                  type="range"
                  min={ch5SliderMinMm}
                  max={ch5SliderMaxMm}
                  step={0.1}
                  value={Number(
                    Math.min(ch5SliderMaxMm, Math.max(ch5SliderMinMm, controlThicknessMm)).toFixed(
                      controlThicknessMm < 1 ? 2 : 1
                    )
                  )}
                  onChange={(e) => onAnodeThicknessMmChange(Number(e.target.value))}
                />
              </>
            ) : (
              <div
                className="sc-fixed-thickness-box"
                data-testid="showcase-thickness-fixed-readout"
              >
                <div className="sc-slider-header">
                  <span>{ui.l2ThicknessLabel}</span>
                  <strong data-testid="showcase-thickness-readout">
                    {formatLocaleFixed(
                      controlThicknessMm,
                      controlThicknessMm < 1 ? 2 : 1,
                      locale
                    )}{' '}
                    mm
                  </strong>
                </div>
                <div className="sc-micro-note">
                  <strong>{ui.l2FixedThicknessTag}:</strong> {ui.l2FixedThicknessNote}
                </div>
              </div>
            )}

            <div className="sc-mini-label">{ui.l2MaterialCompare}</div>
            <div className="sc-mat-row">
              {SHOWCASE_L2_MATERIALS.map((mat) => (
                <button
                  key={mat.materialId}
                  type="button"
                  className={`sc-action-chip ${controlConfig.anodeMaterialId === mat.materialId ? 'is-active' : ''}`}
                  aria-pressed={controlConfig.anodeMaterialId === mat.materialId}
                  data-testid={`showcase-mat-${mat.materialId}`}
                  onClick={() => onSelectAnodeMaterial(mat.materialId)}
                >
                  {mat.label[locale]}
                </button>
              ))}
            </div>

            {snapshot.l2Profile && (
              <div className="sc-l2-metrics-row">
                <span>
                  {ui.l2SolidDropLabel}:{' '}
                  <strong>
                    {formatLocaleFixed(snapshot.l2Profile.solidOhmicDropV * 1000, 2, locale)} mV
                  </strong>
                </span>
                <span>
                  {ui.l2IonicDropLabel}:{' '}
                  <strong>
                    {formatLocaleFixed(snapshot.l2Profile.poreIonicDropV * 1000, 1, locale)} mV
                  </strong>
                </span>
                <span>
                  {ui.l2AnoxicLabel}:{' '}
                  <strong>
                    {formatLocaleFixed(snapshot.l2Profile.anoxicFraction * 100, 0, locale)}%
                  </strong>
                </span>
              </div>
            )}
          </div>
        )}

        {/* Chapter 6: 30-Day Real Dynamic Startup Timelapse (Band 2 state protected!) */}
        {chapterId === 'timelapse' && (
          <div className="sc-chapter-controls" data-testid="showcase-ch6-controls">
            {band2PreservedNotice && (
              <div className="sc-preserved-banner" data-testid="showcase-band2-preserved">
                <span>{ui.timelapsePreservedTitle}</span>
                <button
                  type="button"
                  className="sc-action-chip"
                  data-testid="showcase-run-demo-btn"
                  onClick={onTimelapseRestart}
                >
                  {ui.timelapsePreservedAction}
                </button>
              </div>
            )}
            {band2DemoRestorePending && (
              <div className="sc-micro-note" data-testid="showcase-band2-restore-note">
                {ui.timelapseDemoRestoresNote}
              </div>
            )}

            <div className="sc-control-row">
              <button
                type="button"
                className="sc-action-chip is-primary"
                data-testid="showcase-timelapse-toggle"
                onClick={onTimelapsePlayPause}
              >
                {experiment.running ? `❚❚ ${ui.timelapsePause}` : `▶ ${ui.timelapsePlay}`}
              </button>
              <button
                type="button"
                className="sc-action-chip"
                data-testid="showcase-timelapse-restart"
                onClick={onTimelapseRestart}
              >
                ↺ {ui.timelapseRestart}
              </button>
              <span className="sc-day-badge" data-testid="showcase-timelapse-day">
                {ui.timelapseDayPrefix} {formatLocaleFixed(expDays, 1, locale)} /{' '}
                {experiment.durationDays} {ui.timelapseDayShort}
              </span>
            </div>

            <input
              type="range"
              aria-label={ui.ariaTimelapseSeek}
              data-testid="showcase-timelapse-seek"
              min={0}
              max={experiment.durationDays}
              step={0.1}
              value={Number(Math.min(experiment.durationDays, expDays).toFixed(1))}
              onChange={(e) => onTimelapseSeekDay(Number(e.target.value))}
            />

            <div className="sc-control-row sc-speed-row">
              <span className="sc-mini-label">{ui.timelapseSpeedLabel}:</span>
              {(
                [
                  { mult: 43200, daysPerSec: 0.5 },
                  { mult: 86400, daysPerSec: 1 },
                  { mult: 172800, daysPerSec: 2 },
                ] as const
              ).map((sp) => {
                const label =
                  sp.daysPerSec === 0.5
                    ? `${formatLocaleFixed(0.5, 1, locale)} ${ui.timelapseSpeedUnit}`
                    : `${sp.daysPerSec} ${ui.timelapseSpeedUnit}`;
                return (
                  <button
                    key={sp.mult}
                    type="button"
                    className={`sc-field-pill ${experiment.speedMultiplier === sp.mult ? 'active' : ''}`}
                    aria-pressed={experiment.speedMultiplier === sp.mult}
                    onClick={() => onTimelapseSpeedChange(sp.mult)}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="sc-l2-metrics-row">
              <span>
                {ui.timelapseBiofilmLabel}:{' '}
                <strong>
                  {formatLocaleFixed(experiment.snapshot.biofilmThicknessUm, 1, locale)} µm
                </strong>
              </span>
              <span>
                {ui.timelapseCodRemoval}:{' '}
                <strong>
                  {formatLocaleFixed(experiment.snapshot.codRemovalFraction * 100, 0, locale)}%
                </strong>
              </span>
              <span>
                {ui.timelapseEnergy}:{' '}
                <strong>
                  {formatLocaleFixed(experiment.snapshot.state.cumulativeEnergyJ, 1, locale)} J
                </strong>
              </span>
            </div>

            <TimelapseSparkline
              history={experiment.history}
              durationDays={experiment.durationDays}
              initialCodKgPerM3={experiment.config.initialCodKgPerM3}
              locale={locale}
            />
          </div>
        )}
      </aside>

      {/* Bottom Floating Chapter Progress Rail */}
      <nav
        className="sc-bottom-rail"
        aria-label={ui.ariaChapterNav}
        data-testid="showcase-chapter-rail"
      >
        <button
          type="button"
          className="sc-rail-nav"
          data-testid="showcase-prev-btn"
          aria-label={ui.prevChapter}
          disabled={chapterIndex === 0}
          onClick={onPrevChapter}
        >
          <span aria-hidden="true">←</span>
          <span className="sc-rail-nav-text"> {ui.prevChapter}</span>
        </button>

        <div className="sc-chapter-steps-wrap">
          <div className="sc-chapter-steps">
            {SHOWCASE_CHAPTERS.map((ch, idx) => (
              <button
                key={ch.id}
                ref={idx === chapterIndex ? activeStepBtnRef : undefined}
                type="button"
                className={`sc-step-pill ${idx === chapterIndex ? 'active' : ''} ${idx < chapterIndex ? 'visited' : ''}`}
                aria-current={idx === chapterIndex ? 'step' : undefined}
                aria-label={`${idx + 1}. ${ch.copy[locale].shortLabel}`}
                data-testid={`showcase-step-${ch.id}`}
                onClick={() => onSelectChapter(idx)}
              >
                <span className="sc-step-num">{idx + 1}</span>
                <span className="sc-step-label">{ch.copy[locale].shortLabel}</span>
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          className="sc-rail-nav"
          data-testid="showcase-next-btn"
          aria-label={ui.nextChapter}
          disabled={chapterIndex === SHOWCASE_CHAPTERS.length - 1}
          onClick={onNextChapter}
        >
          <span className="sc-rail-nav-text">{ui.nextChapter} </span>
          <span aria-hidden="true">→</span>
        </button>
      </nav>

      {!use2D && <div className="sc-orbit-hint">{ui.orbitHint}</div>}
    </div>
  );
}
