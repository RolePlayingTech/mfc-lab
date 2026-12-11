import { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_MFC_CONFIG,
  getPresetForTopology,
  TIMELINE_PHASES,
} from '../data/presets.ts';
import { ExplorePanel } from '../features/explore/ExplorePanel.tsx';
import { LivePredictionBar } from '../features/lab/LivePredictionBar.tsx';
import { ViewportLegend } from '../features/lab/ViewportLegend.tsx';
import { ResearchPanel, type ResearchTabId } from '../features/research/ResearchPanel.tsx';
import { detectInitialLocale, getDictionary } from '../i18n/index.ts';
import type { AppMode, Locale, TranslationDictionary } from '../i18n/types.ts';
import { Reactor2DFallback } from '../scene/Reactor2DFallback.tsx';
import { StudioScene } from '../scene/StudioScene.tsx';
import type {
  CameraPreset,
  ReactorPartId,
  SceneExportHandle,
  SceneVisualMode,
  StudioTheme,
} from '../scene/types.ts';
import { parseSimulationJson, serializeSimulationJson } from '../simulation/serialization.ts';
import type { ReactorTopology, SavedRun } from '../simulation/types.ts';
import { useSimulationWorker } from '../worker/useSimulationWorker.ts';

function formatWarningMessage(code: string, t: TranslationDictionary): string {
  switch (code) {
    case 'temperature_out_of_organism_range':
      return t.warnings.temperatureOutOfRange;
    case 'ph_out_of_organism_range':
      return t.warnings.phOutOfRange;
    case 'tight_spacing_oxygen_crossover':
      return t.warnings.tightSpacingOxygenCrossover;
    case 'supply_limited':
      return t.warnings.supplyLimited;
    case 'transport_limited':
      return t.warnings.transportLimited;
    case 'no_feasible_solution':
      return t.warnings.noFeasibleSolution;
    default:
      return t.warnings.outOfRange;
  }
}

const RUNS_STORAGE_KEY = 'mfc-lab-saved-runs-v2';

function isWebGLAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return !!(window.WebGL2RenderingContext && canvas.getContext('webgl2'));
  } catch {
    return false;
  }
}

function loadStoredRuns(): SavedRun[] {
  try {
    const raw = window.localStorage.getItem(RUNS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = parseSimulationJson<SavedRun[]>(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 20) : [];
  } catch {
    return [];
  }
}

export function App() {
  const [locale, setLocale] = useState<Locale>(() =>
    detectInitialLocale(typeof navigator !== 'undefined' ? navigator.language : 'pl')
  );
  const [mode, setMode] = useState<AppMode>('research');
  const [researchTab, setResearchTab] = useState<ResearchTabId>('parameters');
  const [studioTheme, setStudioTheme] = useState<StudioTheme>('light');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('overview');
  const [visualMode, setVisualMode] = useState<SceneVisualMode>('flow');
  const [selectedPart, setSelectedPart] = useState<ReactorPartId | null>(null);
  const [use2D, setUse2D] = useState<boolean>(() => !isWebGLAvailable());
  const [cameraResetCounter, setCameraResetCounter] = useState(0);

  const [runs, setRuns] = useState<SavedRun[]>(() => loadStoredRuns());
  const [slotAId, setSlotAId] = useState<string | null>(null);
  const [slotBId, setSlotBId] = useState<string | null>(null);

  const sceneRef = useRef<SceneExportHandle>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(RUNS_STORAGE_KEY, serializeSimulationJson(runs.slice(0, 20)));
    } catch {
      // Ignore storage quota errors in restricted browsing modes
    }
  }, [runs]);

  const t = getDictionary(locale);
  const sim = useSimulationWorker(DEFAULT_MFC_CONFIG);

  const elapsedDays = sim.snapshot.state.timeS / 86400;
  const elapsedHours = (sim.snapshot.state.timeS % 86400) / 3600;

  const handleTopologySwitch = (topology: ReactorTopology) => {
    if (sim.config.topology === topology) return;
    sim.reset(getPresetForTopology(topology));
    setSelectedPart(topology === 'air-cathode-mfc' ? 'airCathodeWindow' : 'membrane');
  };

  const handleSaveCurrentRun = () => {
    const id = `run-${Date.now()}`;
    const name = `${t.topologies[sim.config.topology].shortName} (${elapsedDays.toFixed(1)}d)`;
    const saved: SavedRun = {
      id,
      name,
      createdAt: new Date().toISOString(),
      config: { ...sim.config, geometry: { ...sim.config.geometry } },
      snapshot: sim.snapshot,
      polarization: sim.polarization,
    };
    setRuns((prev) => [saved, ...prev].slice(0, 20));
    if (!slotAId) setSlotAId(id);
    else if (!slotBId) setSlotBId(id);
  };

  const handleQuickPairCompare = () => {
    // Deterministically simulate 5 days of both flagship reactors inside the Web Worker
    sim.runQuickPairCompare((res) => {
      const now = Date.now();
      const createdAt = new Date().toISOString();
      const runA: SavedRun = {
        id: `pair-hcell-${now}`,
        name: `${t.topologies['dual-chamber-hcell'].shortName} (d${res.days})`,
        createdAt,
        config: res.hcellConfig,
        snapshot: res.hcellSnapshot,
        polarization: res.hcellPolarization,
      };
      const runB: SavedRun = {
        id: `pair-air-${now + 1}`,
        name: `${t.topologies['air-cathode-mfc'].shortName} (d${res.days})`,
        createdAt,
        config: res.airConfig,
        snapshot: res.airSnapshot,
        polarization: res.airPolarization,
      };

      setRuns((prev) => [runB, runA, ...prev].slice(0, 20));
      setSlotAId(runA.id);
      setSlotBId(runB.id);
      setMode('research');
      setResearchTab('runs');
    }, 5);
  };

  const handleLoadRun = (run: SavedRun) => {
    sim.reset({ ...run.config, geometry: { ...run.config.geometry } });
  };

  const handleDeleteRun = (id: string) => {
    setRuns((prev) => prev.filter((r) => r.id !== id));
    if (slotAId === id) setSlotAId(null);
    if (slotBId === id) setSlotBId(null);
  };

  return (
    <div className={`lab-shell theme-${studioTheme}`}>
      {/* Primary Top Bar */}
      <header className="top-bar">
        <div className="brand-group">
          <div className="brand">
            <strong>{t.app.title}</strong>
            <span className="subtitle">{t.topologies[sim.config.topology].name}</span>
          </div>

          <div className="segmented" role="group" aria-label={t.app.topologyLabel}>
            {(['air-cathode-mfc', 'dual-chamber-hcell'] as const).map((topo) => (
              <button
                key={topo}
                type="button"
                className={sim.config.topology === topo ? 'active' : ''}
                onClick={() => handleTopologySwitch(topo)}
              >
                {t.topologies[topo].shortName}
              </button>
            ))}
          </div>
        </div>

        <div className="top-controls">
          <div className="segmented" role="group" aria-label={t.app.modeSwitchLabel}>
            <button
              type="button"
              className={mode === 'explore' ? 'active' : ''}
              onClick={() => setMode('explore')}
            >
              {t.modes.explore.shortLabel}
            </button>
            <button
              type="button"
              className={mode === 'research' ? 'active' : ''}
              onClick={() => setMode('research')}
            >
              {t.modes.research.shortLabel}
            </button>
          </div>

          <div className="segmented" role="group" aria-label={t.app.themeLabel}>
            <button
              type="button"
              className={studioTheme === 'light' ? 'active' : ''}
              onClick={() => setStudioTheme('light')}
            >
              ☀
            </button>
            <button
              type="button"
              className={studioTheme === 'dark' ? 'active' : ''}
              onClick={() => setStudioTheme('dark')}
            >
              ☾
            </button>
          </div>

          <div className="segmented" role="group" aria-label={t.app.languageLabel}>
            <button
              type="button"
              className={locale === 'pl' ? 'active' : ''}
              onClick={() => setLocale('pl')}
            >
              PL
            </button>
            <button
              type="button"
              className={locale === 'en' ? 'active' : ''}
              onClick={() => setLocale('en')}
            >
              EN
            </button>
          </div>

          <button
            type="button"
            className="btn-ghost"
            onClick={() => setUse2D((prev) => !prev)}
          >
            {use2D ? '3D' : '2D'}
          </button>

          <span className="badge-illustrative">
            {sim.config.fidelity} · {t.app.illustrativeBadge}
          </span>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="workspace">
        <section className="viewport-area">
          {/* Studio Controls Bar */}
          <div className="viewport-toolbar">
            <div className="toolbar-left">
              {!use2D && (
                <>
                  <div className="segmented" role="group" aria-label="Visualization mode">
                    {(['static', 'biofilm', 'flow'] as const).map((vm) => (
                      <button
                        key={vm}
                        type="button"
                        className={visualMode === vm ? 'active' : ''}
                        onClick={() => setVisualMode(vm)}
                      >
                        {t.visualModes[vm]}
                      </button>
                    ))}
                  </div>

                  <div className="camera-pills">
                    {(['overview', 'cutaway', 'exploded', 'microscope'] as const).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className={cameraPreset === preset ? 'active' : ''}
                        onClick={() => setCameraPreset(preset)}
                      >
                        {t.explore.cameraViews[preset]}
                      </button>
                    ))}
                    <button
                      type="button"
                      title={t.visualModes.resetCamera}
                      onClick={() => setCameraResetCounter((c) => c + 1)}
                    >
                      ⌂
                    </button>
                  </div>
                </>
              )}
            </div>

            <div className="toolbar-right">
              {!use2D && (
                <>
                  <button
                    type="button"
                    className="btn-small"
                    onClick={() => sceneRef.current?.exportSTL()}
                  >
                    {t.visualModes.exportStl}
                  </button>
                  <button
                    type="button"
                    className="btn-small"
                    onClick={() => sceneRef.current?.exportOBJ()}
                  >
                    {t.visualModes.exportObj}
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn-small"
                onClick={handleQuickPairCompare}
              >
                A/B
              </button>
            </div>
          </div>

          {/* 3D Canvas or Accessible 2D Fallback */}
          <div className="canvas-frame">
            {use2D ? (
              <Reactor2DFallback
                config={sim.config}
                snapshot={sim.snapshot}
                studioTheme={studioTheme}
                selectedPart={selectedPart}
                onSelectPart={setSelectedPart}
                t={t}
              />
            ) : (
              <>
                <StudioScene
                  ref={sceneRef}
                  config={sim.config}
                  snapshot={sim.snapshot}
                  cameraPreset={cameraPreset}
                  visualMode={visualMode}
                  studioTheme={studioTheme}
                  selectedPart={selectedPart}
                  onSelectPart={setSelectedPart}
                  resetCounter={cameraResetCounter}
                />
                <ViewportLegend
                  topology={sim.config.topology}
                  selectedPart={selectedPart}
                  onSelectPart={setSelectedPart}
                  t={t}
                />
              </>
            )}
          </div>

          {sim.error && <div className="banner-error">{sim.error}</div>}
          {sim.snapshot.warnings.length > 0 && (
            <div className="banner-warning" role="status">
              {sim.snapshot.warnings.map((code) => (
                <div key={code} data-warning-code={code}>
                  {formatWarningMessage(code, t)}
                </div>
              ))}
            </div>
          )}

          {/* Live Prediction KPI Strip with real MESS-Parameters p10-p90 overlays */}
          <LivePredictionBar snapshot={sim.snapshot} t={t} />
        </section>

        {/* Right Workbench Panel */}
        <aside className="side-panel">
          {mode === 'explore' ? (
            <ExplorePanel sim={sim} t={t} locale={locale} selectedPart={selectedPart} />
          ) : (
            <ResearchPanel
              sim={sim}
              t={t}
              locale={locale}
              activeTab={researchTab}
              onTabChange={setResearchTab}
              runs={runs}
              slotAId={slotAId}
              slotBId={slotBId}
              onSaveCurrentRun={handleSaveCurrentRun}
              onQuickPairCompare={handleQuickPairCompare}
              onAssignA={setSlotAId}
              onAssignB={setSlotBId}
              onLoadRun={handleLoadRun}
              onDeleteRun={handleDeleteRun}
            />
          )}
        </aside>
      </main>

      {/* Bottom Simulation Transport & Phase Seek Bar */}
      <footer className="timeline-bar">
        <div className="timeline-actions">
          <button
            type="button"
            className="btn-primary"
            onClick={() => (sim.running ? sim.pause() : sim.play())}
          >
            {sim.running ? t.timeline.pause : t.timeline.play}
          </button>
          <button type="button" onClick={() => sim.step(3600)}>
            +1h
          </button>
          <button type="button" onClick={() => sim.step(86400)}>
            +1d
          </button>
          <button type="button" onClick={() => sim.reset()}>
            {t.timeline.reset}
          </button>
        </div>

        <div className="timeline-phases" aria-label={t.timeline.seek}>
          {TIMELINE_PHASES.map((phase) => (
            <button
              key={phase.id}
              type="button"
              className={Math.abs(elapsedDays - phase.targetDay) < 0.4 ? 'active' : ''}
              onClick={() => sim.seekToTime(phase.targetDay * 86400)}
            >
              {t.timeline.phases[phase.id]}
            </button>
          ))}
        </div>

        <div className="timeline-right">
          <div className="timeline-speeds">
            {[
              { label: '1×', value: 1 },
              { label: '1h/s', value: 3600 },
              { label: t.timeline.preset30Days, value: 43200 },
            ].map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={sim.speedMultiplier === opt.value ? 'active' : ''}
                onClick={() => sim.setSpeed(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="timeline-clock">
            <strong>
              {Math.floor(elapsedDays)}
              {t.timeline.days} {elapsedHours.toFixed(1)}
              {t.timeline.hours}
            </strong>
          </div>
        </div>
      </footer>
    </div>
  );
}
