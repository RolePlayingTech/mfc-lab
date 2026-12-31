import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type RefObject,
} from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { ContactShadows, Environment, Grid, Lightformer, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import {
  resolveAnodeMaterial,
  resolveAnodeThickness,
} from '../data/catalogs/materials.ts';
import { getDictionary } from '../i18n/index.ts';
import { cloneConfig } from '../simulation/engine.ts';
import type { ReactorTopology, SimulationConfig, SimulationSnapshot } from '../simulation/types.ts';
import type { ReferenceStatus } from '../worker/protocol.ts';
import {
  createHardwareExportController,
  type HardwareExportController,
  type HardwareExportFormat,
} from './exporters.ts';
import { ProceduralTexturePool } from './materials/proceduralTextures.ts';
import {
  CameraScaleProbe,
  DimensionHighlight3D,
  DimensionHighlightHud,
  DimensionScaleHud,
  resolveDisplayedEffectiveSpacingM,
  type ScaleBarMetrics,
} from './overlays/DimensionScale3D.tsx';
import {
  type ActiveL2FieldKey,
  buildColormapCssGradient,
  computeL2ActiveZoneMetrics,
  extractL2FieldMeta,
} from './overlays/l2Colormaps.ts';
import { Reactor2DFallback } from './Reactor2DFallback.tsx';
import { AirCathodeAssembly, type ExplodeAnimState } from './reactors/AirCathodeAssembly.tsx';
import { DualChamberAssembly } from './reactors/DualChamberAssembly.tsx';
import {
  AIR_CATHODE_SCENE_SCALE_UNITS_PER_M,
  computeAirCathodeLayout,
  computeDualChamberLayout,
  DUAL_CHAMBER_SCENE_SCALE_UNITS_PER_M,
} from './reactors/sharedHardware.tsx';
import { formatLocaleFixed, SCENE_COPY } from './sceneCopy.ts';
import {
  type CameraPreset,
  type GraphicsQuality,
  type GraphicsQualityPreference,
  type HighlightedDimension,
  type L2FieldKey,
  normalizeVisualMode,
  type ReactorPartId,
  resolveFlowVisualActivity,
  type SceneExportHandle,
  type SceneVisualMode,
  type ShowcaseDirectorState,
  type StudioTheme,
} from './types.ts';
import {
  createDemandFramePump,
  detectDeviceCapabilities,
  isSoftwareWebGLRendererString,
  resolveInitialAutoQuality,
  resolveTargetFrameIntervalMs,
  shouldInvalidateDemandScene,
  stepDownQuality,
} from './webglLifecycle.ts';
import './scene-overlays.css';

export interface StudioSceneProps {
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  cameraPreset: CameraPreset;
  visualMode: SceneVisualMode;
  studioTheme: StudioTheme;
  selectedPart: ReactorPartId | null;
  onSelectPart: (part: ReactorPartId) => void;
  resetCounter: number;
  /** Optional controlled graphics quality tier (defaults to adaptive Auto / HQ / Bal / Eco) */
  graphicsQuality?: GraphicsQualityPreference;
  onGraphicsQualityChange?: (quality: GraphicsQualityPreference) => void;
  /** Optional explicit UI locale override (falls back cleanly to <html lang>) */
  locale?: 'en' | 'pl';
  /** Optional Wave 2 Showcase Mode director choreography hook (shares exact same <Canvas>) */
  showcaseDirector?: ShowcaseDirectorState | null;
  /** Explicit atomic scene sync status (Issue #37) */
  syncStatus?: ReferenceStatus;
  /** Optional error detail when syncStatus === 'error' */
  syncError?: string | null;
  /** True when recovery requires restarting a crashed/degraded worker */
  needsWorkerRestart?: boolean;
  /** Retry solve or restart worker action */
  onRetrySync?: () => void;
  /** Interactive reactor geometry dimension to highlight in 3D & 2D (#63/#60) */
  highlightedDimension?: HighlightedDimension | null;
}

/**
 * Determines whether the live viewport scene diverges from canonical assembled hardware
 * (cutaway hidden front walls, exploded axial offsets, active tween, or micro-EET override)
 * and therefore requires a transient layer-2 canonical assembled mount for STL/OBJ export (#42).
 */
export function needsCanonicalExportRemount(params: {
  readonly hideFrontWall: boolean;
  readonly targetExplodeFactor: number;
  readonly currentExplodeFactor: number;
  readonly overrideMicroEet: boolean;
}): boolean {
  return (
    params.overrideMicroEet ||
    params.hideFrontWall ||
    params.targetExplodeFactor > 1e-4 ||
    params.currentExplodeFactor > 1e-4
  );
}

const NOOP_SELECT_PART = () => {};
const EXPORT_HIDDEN_LAYER = 2;

export interface SceneExportErrorState {
  readonly format: HardwareExportFormat;
  readonly reason: 'export_failed' | 'context_lost';
  readonly detail: string;
}

/**
 * Actionable localized EN/PL export failure feedback banner rendered inside `StudioScene` (#51).
 */
export function ExportErrorBanner({
  error,
  locale,
  onRetry,
  onDismiss,
}: {
  error: SceneExportErrorState;
  locale: 'en' | 'pl';
  onRetry?: () => void;
  onDismiss: () => void;
}) {
  const copy = SCENE_COPY[locale];
  const message =
    error.reason === 'context_lost'
      ? copy.exportErrorContextLost
      : error.format === 'stl'
        ? copy.exportErrorStl
        : copy.exportErrorObj;

  return (
    <div
      className="scene-sync-pill is-error"
      role="alert"
      data-testid="scene-export-error"
      data-export-format={error.format}
      title={error.detail || message}
    >
      <span>{message}</span>
      {error.reason !== 'context_lost' && onRetry && (
        <button
          type="button"
          className="scene-sync-retry-btn"
          data-testid="scene-export-retry-btn"
          onClick={onRetry}
        >
          {copy.exportRetryBtn}
        </button>
      )}
      <button
        type="button"
        className="scene-sync-retry-btn"
        data-testid="scene-export-dismiss-btn"
        aria-label={copy.exportDismissBtn}
        onClick={onDismiss}
      >
        ×
      </button>
    </div>
  );
}

/**
 * Compact, accessible 3D top HUD bar (#64 Part C):
 * - Replaces the 4 persistent quality preset buttons (Auto/HQ/Śr./Eco) with ONE compact
 *   accessible settings popover labeled in plain PL/EN ("Automatyczna / Wysoka / Średnia / Oszczędna"
 *   | "Automatic / High / Medium / Eco").
 * - Hides the persistent "Pole 1D: tylko L2 (L1)" badge in ordinary L0/L1 view; shows a concise
 *   localized explanation ONLY when the user explicitly clicks the 1D spatial field control inside
 *   the settings menu while in L0/L1. Never fabricates 1D fields in L0/L1.
 */
export interface StudioTopBarHudProps {
  readonly fidelity: SimulationConfig['fidelity'];
  readonly fidelityBadgeText: string;
  readonly hasL2Profile: boolean;
  readonly syncStatus: ReferenceStatus;
  readonly syncError: string | null;
  readonly needsWorkerRestart: boolean;
  readonly onRetrySync?: () => void;
  readonly exportError: SceneExportErrorState | null;
  readonly onRetryExport?: (format: HardwareExportFormat) => void;
  readonly onDismissExportError: () => void;
  readonly activePref: GraphicsQualityPreference;
  readonly effectiveQuality: GraphicsQuality;
  readonly onQualityChange: (pref: GraphicsQualityPreference) => void;
  readonly locale: 'en' | 'pl';
  /** Optional test/SSR initial popover open state (defaults to false). */
  readonly defaultMenuOpen?: boolean;
  /** Optional test/SSR initial 1D-field unavailable notice state (defaults to false). */
  readonly defaultShowL2UnavailableNotice?: boolean;
}

export function StudioTopBarHud({
  fidelity,
  fidelityBadgeText,
  hasL2Profile,
  syncStatus,
  syncError,
  needsWorkerRestart,
  onRetrySync,
  exportError,
  onRetryExport,
  onDismissExportError,
  activePref,
  effectiveQuality,
  onQualityChange,
  locale,
  defaultMenuOpen = false,
  defaultShowL2UnavailableNotice = false,
}: StudioTopBarHudProps) {
  const copy = SCENE_COPY[locale];
  const [menuOpen, setMenuOpen] = useState(defaultMenuOpen);
  const [showL2UnavailableNotice, setShowL2UnavailableNotice] = useState(
    defaultShowL2UnavailableNotice
  );
  const menuWrapRef = useRef<HTMLDivElement>(null);
  const triggerBtnRef = useRef<HTMLButtonElement>(null);
  const l2NoticeRef = useRef<HTMLParagraphElement>(null);

  // Auto-clear on-demand L2 unavailable notice when user switches to L2
  const effectiveShowL2Notice = fidelity !== 'L2' && showL2UnavailableNotice;

  useEffect(() => {
    if (effectiveShowL2Notice) {
      l2NoticeRef.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [effectiveShowL2Notice]);

  // Attach outside-click & Escape listeners ONLY while popover is open (0 idle listeners!)
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (ev: PointerEvent) => {
      const wrap = menuWrapRef.current;
      if (wrap && !wrap.contains(ev.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        setMenuOpen(false);
        triggerBtnRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const qualityOptions: ReadonlyArray<{ id: GraphicsQualityPreference; label: string }> = [
    { id: 'auto', label: copy.qualityAuto },
    { id: 'high', label: copy.qualityHigh },
    { id: 'balanced', label: copy.qualityBalanced },
    { id: 'eco', label: copy.qualityEco },
  ];

  const resolvedTierLabel =
    effectiveQuality === 'high'
      ? copy.qualityHigh
      : effectiveQuality === 'balanced'
        ? copy.qualityBalanced
        : copy.qualityEco;

  const activeChoiceLabel =
    activePref === 'auto'
      ? `${copy.qualityAuto} (${resolvedTierLabel})`
      : (qualityOptions.find((q) => q.id === activePref)?.label ?? resolvedTierLabel);

  return (
    <div className="studio-top-bar">
      <div className="studio-top-badge" data-testid="studio-fidelity-badge">
        <span className={`studio-fidelity-dot fidelity-${fidelity}`} aria-hidden="true" />
        <span className="studio-top-badge-text">{fidelityBadgeText}</span>
      </div>

      {syncStatus === 'updating' && (
        <span
          className="scene-sync-pill is-updating"
          role="status"
          aria-live="polite"
          data-testid="scene-sync-status"
          title={copy.syncUpdatingDetail}
        >
          {copy.syncUpdatingBadge}
        </span>
      )}
      {syncStatus === 'error' && (
        <div
          className="scene-sync-pill is-error"
          role="alert"
          data-testid="scene-sync-error"
          title={syncError ?? copy.syncErrorBadge}
        >
          <span>{copy.syncErrorBadge}</span>
          {onRetrySync && (
            <button
              type="button"
              className="scene-sync-retry-btn"
              data-testid="scene-sync-retry-btn"
              onClick={onRetrySync}
            >
              {needsWorkerRestart ? copy.syncRestartBtn : copy.syncRetryBtn}
            </button>
          )}
        </div>
      )}

      {exportError && (
        <ExportErrorBanner
          error={exportError}
          locale={locale}
          onRetry={onRetryExport ? () => onRetryExport(exportError.format) : undefined}
          onDismiss={onDismissExportError}
        />
      )}

      <div className="studio-topright-hud">
        {/* Show L2 computing indicator ONLY while L2 is actively solving; never show persistent L1/L0 clutter badge */}
        {fidelity === 'L2' && !hasL2Profile && (
          <span
            className="studio-l2-unavailable-chip"
            data-testid="l2-field-computing-chip"
            role="status"
          >
            {copy.l2Computing}
          </span>
        )}

        <div
          ref={menuWrapRef}
          className="studio-settings-wrap"
          data-testid="graphics-quality-toggle"
        >
          <button
            ref={triggerBtnRef}
            type="button"
            className={`studio-settings-trigger${menuOpen ? ' is-open' : ''}`}
            data-testid="graphics-quality-menu-btn"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-controls="studio-quality-settings-popover"
            aria-label={`${copy.qualityMenuAria}: ${activeChoiceLabel}`}
            title={`${copy.qualityGroupAria}: ${activeChoiceLabel}`}
            onClick={() => setMenuOpen((prev) => !prev)}
          >
            <span className="studio-settings-icon" aria-hidden="true">
              ⚙
            </span>
            <span>{copy.qualityMenuBtnLabel}</span>
          </button>

          {menuOpen && (
            <div
              id="studio-quality-settings-popover"
              className="studio-settings-popover"
              role="menu"
              aria-label={copy.qualityMenuAria}
              data-testid="graphics-quality-menu"
            >
              <div className="studio-settings-header-row">
                <div className="studio-settings-heading">{copy.qualityMenuHeading}</div>
                <button
                  type="button"
                  className="studio-settings-close-btn"
                  data-testid="graphics-quality-menu-close"
                  aria-label={copy.qualityMenuCloseAria}
                  onClick={() => {
                    setMenuOpen(false);
                    triggerBtnRef.current?.focus();
                  }}
                >
                  ×
                </button>
              </div>
              <p className="studio-settings-note">{copy.qualityMenuPhysicsNote}</p>

              <div className="studio-settings-options" role="group" aria-label={copy.qualityGroupAria}>
                {qualityOptions.map((q) => {
                  const isActive = activePref === q.id;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isActive}
                      className={`studio-settings-option${isActive ? ' active' : ''}`}
                      data-testid={`graphics-quality-option-${q.id}`}
                      onClick={() => {
                        onQualityChange(q.id);
                        setMenuOpen(false);
                      }}
                    >
                      <span className="studio-settings-option-main">
                        <span className="studio-settings-check" aria-hidden="true">
                          {isActive ? '●' : '○'}
                        </span>
                        <span>{q.label}</span>
                      </span>
                      {q.id === 'auto' && (
                        <span className="studio-settings-subtag">
                          {copy.qualityAutoActivePrefix}: {resolvedTierLabel}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="studio-settings-divider" />

              {fidelity === 'L2' ? (
                <div className="studio-settings-l2-row is-available">
                  <span>{copy.l2MenuTriggerLabel}</span>
                  <span className="studio-settings-subtag">
                    {hasL2Profile ? copy.l2MenuAvailableTag : copy.l2Computing}
                  </span>
                </div>
              ) : (
                <div className="studio-settings-l2-section">
                  <button
                    type="button"
                    role="menuitem"
                    className="studio-settings-l2-btn"
                    data-testid="l2-field-unavailable-trigger"
                    aria-expanded={effectiveShowL2Notice}
                    onClick={() => setShowL2UnavailableNotice((prev) => !prev)}
                  >
                    <span>{copy.l2MenuTriggerLabel}</span>
                    <span className="studio-settings-subtag">{copy.l2MenuUnavailableTag}</span>
                  </button>
                  {effectiveShowL2Notice && (
                    <p
                      ref={l2NoticeRef}
                      className="studio-settings-l2-notice"
                      role="status"
                      data-testid="l2-field-unavailable-notice"
                    >
                      {copy.l2UnavailableActionNotice}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface FrozenCanonicalExportRequest {
  readonly id: number;
  readonly format: HardwareExportFormat;
  readonly topology: ReactorTopology;
  readonly filename: string;
  readonly sceneUnitsPerMeter: number;
  readonly config: SimulationConfig;
  readonly snapshot: SimulationSnapshot;
  readonly studioTheme: StudioTheme;
  readonly quality: GraphicsQuality;
  readonly locale: 'en' | 'pl';
}

/**
 * Transient, camera-invisible (Three.js layer 2) canonical assembled reactor mount used ONLY
 * during STL/OBJ export when the live viewport is in Cutaway, Exploded, Microscope, or Micro-EET
 * mode so exported hardware NEVER drops front walls or bakes visual exploded offsets (#42, #51).
 * Driven strictly by a frozen `{ id, format, topology, filename, config, snapshot, ... }` request
 * and freezes hardware geometry synchronously BEFORE awaiting dynamic exporter chunk import.
 */
function CanonicalExportMount({
  request,
  texturePool,
  exportController,
  onError,
  onComplete,
}: {
  request: FrozenCanonicalExportRequest;
  texturePool: ProceduralTexturePool;
  exportController: HardwareExportController;
  onError: (format: HardwareExportFormat, detail: string) => void;
  onComplete: (id: number) => void;
}) {
  const canonicalGroupRef = useRef<THREE.Group>(null);

  useLayoutEffect(() => {
    const group = canonicalGroupRef.current;
    if (!group) return;
    group.traverse((obj) => {
      obj.layers.set(EXPORT_HIDDEN_LAYER);
    });
  });

  useEffect(() => {
    let active = true;
    const group = canonicalGroupRef.current;
    void exportController.runCanonicalRemountExport({
      exportId: request.id,
      format: request.format,
      topology: request.topology,
      filename: request.filename,
      sceneUnitsPerMeter: request.sceneUnitsPerMeter,
      group: group && group.parent !== null ? group : null,
      units: 'mm',
      isActive: () => active,
      onError,
      onSettled: (id) => {
        if (active) {
          onComplete(id);
        }
      },
    });
    return () => {
      active = false;
    };
  }, [request, exportController, onError, onComplete]);

  return (
    <group ref={canonicalGroupRef} name="canonical_hardware_export_mount">
      {request.topology === 'air-cathode-mfc' ? (
        <AirCathodeAssembly
          config={request.config}
          snapshot={request.snapshot}
          cameraPreset="overview"
          visualMode="static"
          studioTheme={request.studioTheme}
          selectedPart={null}
          hoveredPart={null}
          onSelectPart={NOOP_SELECT_PART}
          texturePool={texturePool}
          quality={request.quality}
          activeL2Field="off"
          explodeOverride={0}
          cutawayOverride={false}
          reducedMotion
          locale={request.locale}
        />
      ) : (
        <DualChamberAssembly
          config={request.config}
          snapshot={request.snapshot}
          cameraPreset="overview"
          visualMode="static"
          studioTheme={request.studioTheme}
          selectedPart={null}
          hoveredPart={null}
          onSelectPart={NOOP_SELECT_PART}
          texturePool={texturePool}
          quality={request.quality}
          activeL2Field="off"
          explodeOverride={0}
          cutawayOverride={false}
          reducedMotion
          locale={request.locale}
        />
      )}
    </group>
  );
}

interface CameraPose {
  pos: [number, number, number];
  target: [number, number, number];
}

const L2_FIELD_OPTIONS: readonly { key: L2FieldKey; label: string }[] = [
  { key: 'substrate', label: 'S(x)' },
  { key: 'oxygen', label: 'O₂(x)' },
  { key: 'current', label: 'i_v(x)' },
  { key: 'phi_s', label: 'φ_s' },
  { key: 'phi_l', label: 'φ_l' },
  { key: 'off', label: 'Off' },
];

const UP_AXIS = new THREE.Vector3(0, 1, 0);

/**
 * Computes hero camera pose & OrbitControls target from the shared parametric layout.
 * H-Cell default Overview & Cutaway frame from front-left so the anode & L2 S(x) cross-section
 * are never occluded by the central membrane clamping flange.
 */
function computeCameraPose(
  config: SimulationConfig,
  preset: CameraPreset,
  explodeOverride?: number
): CameraPose {
  if (config.topology === 'air-cathode-mfc') {
    const layout = computeAirCathodeLayout(config, preset, explodeOverride);
    if (preset === 'microscope') {
      const targetX =
        layout.anodeX + (layout.isBrush ? layout.anodeHalfX * 0.22 : layout.anodeHalfX + 0.012);
      const gap = Math.max(0.2, layout.cathodeX - layout.anodeX);
      const offsetX = THREE.MathUtils.clamp(gap * 0.44, 0.18, 0.29);
      const camZ = THREE.MathUtils.clamp(layout.electrodeSide * 0.62, 0.54, 0.76);
      return {
        pos: [targetX + offsetX, 0.05, camZ],
        target: [targetX, 0.01, 0],
      };
    }
    if (preset === 'cutaway') {
      return { pos: [0.88, 0.62, 4.48], target: [0.02, -0.06, 0.12] };
    }
    if (preset === 'exploded') {
      return { pos: [3.2, 2.28, 6.55], target: [0.05, -0.02, 0.12] };
    }
    return { pos: [2.72, 1.9, 4.18], target: [0, -0.04, 0.16] };
  }

  // Dual-Chamber H-Cell: front-left oblique angle exposes anode + L2 S(x) clearly in front of central flange
  const layout = computeDualChamberLayout(config, preset, explodeOverride);
  if (preset === 'microscope') {
    const targetX =
      layout.anodeX + (layout.isBrush ? layout.anodeHalfX * 0.22 : layout.anodeHalfX + 0.012);
    const maxOffsetX = Math.max(0.08, -0.14 - targetX);
    const offsetX = Math.min(0.24, maxOffsetX);
    const camZ = THREE.MathUtils.clamp(layout.electrodeSide * 0.64, 0.56, 0.78);
    return {
      pos: [targetX + offsetX, 0.05, camZ],
      target: [targetX, 0.01, 0],
    };
  }
  if (preset === 'cutaway') {
    return { pos: [-0.72, 0.64, 4.76], target: [-0.08, -0.06, 0.12] };
  }
  if (preset === 'exploded') {
    return { pos: [-3.15, 2.34, 6.85], target: [0, -0.02, 0.12] };
  }
  return { pos: [-2.18, 1.94, 4.72], target: [0, -0.04, 0.16] };
}

/**
 * Demand-driven frame scheduler & GPU-side explode tween driver inside `<Canvas>`.
 * - Under `frameloop="demand"`, renders ZERO frames when static, zero-activity flow, reducedMotion,
 *   off-screen, or tab hidden (`shouldInvalidateDemandScene`).
 * - Delegates continuous animation pacing to `createDemandFramePump` so software WebGL renderers
 *   sleep 180 ms via timer between draws (zero 60 Hz RAF spin) while hardware GPUs stay full-rate,
 *   and cleanly cancels pending RAF + timeout on unmount or hide.
 * - Triggers ONE crisp redraw when visibility restores (`hidden -> visible`) without idle churn.
 * - Smoothly drives `explodeAnimRef` inside `useFrame` with ZERO React state churn or ContactShadows rebakes.
 * - Adaptive frame-pacing hysteresis automatically steps down `'auto'` quality (high -> balanced -> eco)
 *   if sustained active frame times drop below target responsiveness.
 */
function DemandFrameScheduler({
  needsContinuousFrames,
  canInvalidate,
  targetIntervalMs,
  isSoftwareRenderer,
  autoAdaptEnabled,
  currentQuality,
  onStepDownQuality,
  explodeAnimRef,
  targetExplode,
  reducedMotion,
  invalidationKey,
}: {
  needsContinuousFrames: boolean;
  canInvalidate: boolean;
  targetIntervalMs: number;
  isSoftwareRenderer: boolean;
  autoAdaptEnabled: boolean;
  currentQuality: GraphicsQuality;
  onStepDownQuality: () => void;
  explodeAnimRef: RefObject<ExplodeAnimState>;
  targetExplode: number;
  reducedMotion: boolean;
  invalidationKey: string;
}) {
  const { invalidate } = useThree();
  const slowStreakRef = useRef(0);
  const lastStepDownTsRef = useRef(0);
  const lastActiveFrameTsRef = useRef<number | null>(null);
  const canInvalidateRef = useRef(canInvalidate);

  useEffect(() => {
    canInvalidateRef.current = canInvalidate;
  }, [canInvalidate]);

  // Reset adaptive slow streak whenever effective quality tier changes
  useEffect(() => {
    slowStreakRef.current = 0;
    lastActiveFrameTsRef.current = null;
  }, [currentQuality]);

  // Sync explode animation target & trigger immediate redraw ONLY while visible/renderable
  // (re-runs with 1 crisp redraw when tab restores or canvas scrolls back into view)
  useEffect(() => {
    if (explodeAnimRef.current) {
      explodeAnimRef.current.target = targetExplode;
      if (reducedMotion) {
        explodeAnimRef.current.current = targetExplode;
      }
    }
    if (canInvalidate) {
      invalidate();
    }
  }, [invalidationKey, targetExplode, reducedMotion, canInvalidate, explodeAnimRef, invalidate]);

  // Controlled continuous frame pump ONLY when animations are genuinely active AND visible
  useEffect(() => {
    if (!needsContinuousFrames || !canInvalidate) {
      lastActiveFrameTsRef.current = null;
      slowStreakRef.current = 0;
      return;
    }

    const pump = createDemandFramePump({
      targetIntervalMs,
      isSoftwareRenderer,
      onDraw: () => {
        if (canInvalidateRef.current) {
          invalidate();
        }
      },
    });
    return () => {
      pump.stop();
    };
  }, [needsContinuousFrames, canInvalidate, targetIntervalMs, isSoftwareRenderer, invalidate]);

  useFrame((_, delta) => {
    // 1. GPU-driven smooth explode tween (0 React re-renders!)
    const anim = explodeAnimRef.current;
    if (anim) {
      const diff = anim.target - anim.current;
      if (Math.abs(diff) > 0.002) {
        if (reducedMotion) {
          anim.current = anim.target;
        } else {
          anim.current += diff * Math.min(1, delta * 7.2);
          if (Math.abs(anim.target - anim.current) <= 0.002) {
            anim.current = anim.target;
          }
        }
        if (canInvalidateRef.current) {
          invalidate();
        }
      }
    }

    // 2. Adaptive quality frame-pacing hysteresis (high -> balanced -> eco) when preference === 'auto'
    if (
      autoAdaptEnabled &&
      needsContinuousFrames &&
      canInvalidateRef.current &&
      !isSoftwareRenderer &&
      currentQuality !== 'eco'
    ) {
      const now = performance.now();
      const prev = lastActiveFrameTsRef.current;
      lastActiveFrameTsRef.current = now;
      if (prev !== null) {
        const dtMs = now - prev;
        const slowThreshold = currentQuality === 'high' ? 52 : 68;
        // Ignore long pauses caused by tab switches (> 400ms)
        if (dtMs > slowThreshold && dtMs < 400) {
          slowStreakRef.current += 1;
          if (slowStreakRef.current >= 18 && now - lastStepDownTsRef.current > 8000) {
            slowStreakRef.current = 0;
            lastStepDownTsRef.current = now;
            onStepDownQuality();
          }
        } else if (dtMs <= slowThreshold) {
          slowStreakRef.current = Math.max(0, slowStreakRef.current - 1);
        }
      }
    }
  });

  return null;
}

function CameraRig({
  pose,
  triggerKey,
  autoOrbitSpeed = 0,
  reducedMotion = false,
  touchScrollLocked = false,
}: {
  pose: CameraPose;
  /** Only changes on preset/topology/reset/director transitions — NEVER on microscope parameter edits! */
  triggerKey: string;
  autoOrbitSpeed?: number;
  reducedMotion?: boolean;
  touchScrollLocked?: boolean;
}) {
  const { camera, invalidate } = useThree();
  const controlsRef = useRef<ComponentRef<typeof OrbitControls>>(null);
  const goalPos = useRef(new THREE.Vector3(...pose.pos));
  const goalTarget = useRef(new THREE.Vector3(...pose.target));
  const orbitOffsetScratch = useRef(new THREE.Vector3());
  const animating = useRef(true);
  const userOverrodeOrbit = useRef(false);
  const lastTriggerKeyRef = useRef(triggerKey);

  const [px, py, pz] = pose.pos;
  const [tx, ty, tz] = pose.target;

  // Explicit preset/topology/reset/director transition always flies camera cleanly
  useEffect(() => {
    const isExplicitTransition = lastTriggerKeyRef.current !== triggerKey;
    lastTriggerKeyRef.current = triggerKey;

    if (isExplicitTransition) {
      goalPos.current.set(px, py, pz);
      goalTarget.current.set(tx, ty, tz);
      animating.current = true;
      userOverrodeOrbit.current = false;
      invalidate();
    } else if (!userOverrodeOrbit.current) {
      // Gently track microscope electrode position ONLY if user hasn't manually orbited
      goalPos.current.set(px, py, pz);
      goalTarget.current.set(tx, ty, tz);
      animating.current = true;
      invalidate();
    }
  }, [triggerKey, px, py, pz, tx, ty, tz, invalidate]);

  const touchesConfig = useMemo<Partial<{ ONE: THREE.TOUCH; TWO: THREE.TOUCH }>>(
    () =>
      touchScrollLocked
        ? { ONE: undefined, TWO: THREE.TOUCH.DOLLY_ROTATE }
        : { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN },
    [touchScrollLocked]
  );

  // Explicitly sync controls.touches on lock/unlock because R3F merges props without clearing omitted keys
  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    if (touchScrollLocked) {
      controls.touches.ONE = undefined;
      controls.touches.TWO = THREE.TOUCH.DOLLY_ROTATE;
    } else {
      controls.touches.ONE = THREE.TOUCH.ROTATE;
      controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
    }
  }, [touchScrollLocked]);

  useFrame((_, delta) => {
    const controls = controlsRef.current;
    if (animating.current) {
      const alpha = reducedMotion ? 1 : Math.min(1, delta * 5.8);
      camera.position.lerp(goalPos.current, alpha);
      if (controls) {
        controls.target.lerp(goalTarget.current, alpha);
        controls.update();
      }
      const posDone = camera.position.distanceTo(goalPos.current) < 0.01;
      const targetDone = !controls || controls.target.distanceTo(goalTarget.current) < 0.01;
      if (posDone && targetDone) {
        camera.position.copy(goalPos.current);
        if (controls) {
          controls.target.copy(goalTarget.current);
          controls.update();
        }
        animating.current = false;
      } else {
        invalidate();
      }
      return;
    }

    if (autoOrbitSpeed !== 0 && !reducedMotion && !userOverrodeOrbit.current && controls) {
      const offset = orbitOffsetScratch.current.copy(camera.position).sub(controls.target);
      offset.applyAxisAngle(UP_AXIS, autoOrbitSpeed * delta);
      camera.position.copy(controls.target).add(offset);
      controls.update();
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      minDistance={0.42}
      maxDistance={12}
      enableDamping
      touches={touchesConfig}
      onStart={() => {
        animating.current = false;
        userOverrodeOrbit.current = true;
      }}
    />
  );
}

const INITIAL_CAMERA_POS: [number, number, number] = [2.75, 1.92, 4.05];

/**
 * Memoized offline procedural HDRI softbox environment for realistic acrylic, metallic mesh,
 * and carbon-fiber specular highlights. Never recreates PMREM cubemaps on simulation ticks.
 */
const StudioEnvironment = memo(function StudioEnvironment({
  theme,
  resolution,
}: {
  theme: StudioTheme;
  resolution: number;
}) {
  return (
    <Environment resolution={resolution} frames={1}>
      <Lightformer
        name={`softbox_key_${theme}`}
        form="rect"
        intensity={theme === 'dark' ? 2.4 : 2.3}
        position={[0, 6.2, 1]}
        rotation={[Math.PI / 2, 0, 0]}
        scale={[11, 6, 1]}
        color="#ffffff"
      />
      <Lightformer
        form="rect"
        intensity={theme === 'dark' ? 1.85 : 1.5}
        position={[-6, 2.4, 4.5]}
        rotation={[0, Math.PI / 3, 0]}
        scale={[6.5, 4.2, 1]}
        color="#e0f2fe"
      />
      <Lightformer
        form="rect"
        intensity={theme === 'dark' ? 1.5 : 1.25}
        position={[6, 3, -3]}
        rotation={[0, -Math.PI / 3, 0]}
        scale={[6.5, 4.2, 1]}
        color="#f8fafc"
      />
      <Lightformer
        form="ring"
        intensity={theme === 'dark' ? 1.1 : 0.85}
        position={[0, 1.5, 6.5]}
        rotation={[0, Math.PI, 0]}
        scale={[4.5, 4.5, 1]}
        color="#f1f5f9"
      />
    </Environment>
  );
});

const StudioContactShadows = memo(function StudioContactShadows({
  floorY,
  isLight,
  layoutKey,
}: {
  floorY: number;
  isLight: boolean;
  layoutKey: string;
}) {
  const position = useMemo<[number, number, number]>(() => [0, floorY + 0.004, 0.2], [floorY]);
  return (
    <ContactShadows
      name={`contact_shadows_${layoutKey}`}
      frames={1}
      position={position}
      opacity={isLight ? 0.34 : 0.44}
      scale={11}
      blur={2.1}
      far={4.5}
    />
  );
});

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handler = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  return reduced;
}

function useTouchViewport(): boolean {
  const [isTouch, setIsTouch] = useState<boolean>(() => {
    const caps = detectDeviceCapabilities();
    return caps.isCoarsePointer || caps.isNarrowViewport;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mqCoarse = window.matchMedia('(pointer: coarse)');
    const mqNarrow = window.matchMedia('(max-width: 899px)');
    const update = () => setIsTouch(mqCoarse.matches || mqNarrow.matches);
    update();
    mqCoarse.addEventListener('change', update);
    mqNarrow.addEventListener('change', update);
    return () => {
      mqCoarse.removeEventListener('change', update);
      mqNarrow.removeEventListener('change', update);
    };
  }, []);

  return isTouch;
}

function useDetectedLocale(explicitLocale?: 'en' | 'pl'): 'en' | 'pl' {
  const [docLang, setDocLang] = useState<'en' | 'pl'>(() => {
    if (typeof document === 'undefined') return 'en';
    return document.documentElement.lang?.toLowerCase().startsWith('pl') ? 'pl' : 'en';
  });

  useEffect(() => {
    if (
      explicitLocale ||
      typeof document === 'undefined' ||
      typeof MutationObserver === 'undefined'
    ) {
      return;
    }
    const readLang = () =>
      setDocLang(document.documentElement.lang?.toLowerCase().startsWith('pl') ? 'pl' : 'en');
    readLang();
    const obs = new MutationObserver(readLang);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    return () => obs.disconnect();
  }, [explicitLocale]);

  return explicitLocale ?? docLang;
}

export const StudioScene = forwardRef<SceneExportHandle, StudioSceneProps>(function StudioScene(
  {
    config,
    snapshot,
    cameraPreset,
    visualMode,
    studioTheme,
    selectedPart,
    onSelectPart,
    resetCounter,
    graphicsQuality,
    onGraphicsQualityChange,
    locale,
    showcaseDirector,
    syncStatus = 'ready',
    syncError = null,
    needsWorkerRestart = false,
    onRetrySync,
    highlightedDimension = null,
  },
  ref
) {
  const normalizedVisualMode = normalizeVisualMode(visualMode);
  const flowActivity = useMemo(
    () => resolveFlowVisualActivity(config, snapshot, normalizedVisualMode),
    [config, snapshot, normalizedVisualMode]
  );
  const rootContainerRef = useRef<HTMLDivElement>(null);
  const exportGroupRef = useRef<THREE.Group>(null);
  const contextCleanupRef = useRef<(() => void) | null>(null);

  const [internalResetCount, setInternalResetCount] = useState(0);
  const [pendingCanonicalExport, setPendingCanonicalExport] =
    useState<FrozenCanonicalExportRequest | null>(null);
  const [exportError, setExportError] = useState<SceneExportErrorState | null>(null);
  const [exportController] = useState<HardwareExportController>(() =>
    createHardwareExportController()
  );
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      exportController.cancelAll();
    };
  }, [exportController]);
  const [hoveredPart, setHoveredPart] = useState<ReactorPartId | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [canvasRemountKey, setCanvasRemountKey] = useState(0);
  const [isCanvasVisible, setIsCanvasVisible] = useState(true);
  const [isTabVisible, setIsTabVisible] = useState<boolean>(() =>
    typeof document !== 'undefined' ? !document.hidden : true
  );
  const [isSoftwareRenderer, setIsSoftwareRenderer] = useState(false);

  const reducedMotion = usePrefersReducedMotion();
  const isTouchViewport = useTouchViewport();
  const [touchOrbitUnlocked, setTouchOrbitUnlocked] = useState(false);

  const activeLocale = useDetectedLocale(locale);
  const copy = SCENE_COPY[activeLocale];
  const dict = useMemo(() => getDictionary(activeLocale), [activeLocale]);

  // Adaptive 'auto' quality preference as smart default (manual HQ/Bal/Eco/Auto override preserved)
  const [qualityPref, setQualityPref] = useState<GraphicsQualityPreference>('auto');
  const [autoResolvedQuality, setAutoResolvedQuality] = useState<GraphicsQuality>(() =>
    resolveInitialAutoQuality(detectDeviceCapabilities())
  );

  const activePref: GraphicsQualityPreference = graphicsQuality ?? qualityPref;
  const effectiveQuality: GraphicsQuality =
    activePref === 'auto' ? autoResolvedQuality : activePref;

  const handleQualityChange = useCallback(
    (pref: GraphicsQualityPreference) => {
      setQualityPref(pref);
      if (onGraphicsQualityChange) {
        onGraphicsQualityChange(pref);
      }
    },
    [onGraphicsQualityChange]
  );

  const handleStepDownQuality = useCallback(() => {
    setAutoResolvedQuality((prev) => stepDownQuality(prev));
  }, []);

  // Track viewport visibility & browser tab visibility to pause WebGL completely off-screen / hidden
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisChange = () => setIsTabVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVisChange);
    return () => document.removeEventListener('visibilitychange', onVisChange);
  }, []);

  useEffect(() => {
    const el = rootContainerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setIsCanvasVisible(entry.isIntersecting);
        }
      },
      { threshold: 0.01 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Clean up WebGL context event listeners on unmount
  useEffect(() => {
    return () => {
      contextCleanupRef.current?.();
      contextCleanupRef.current = null;
    };
  }, []);

  // Detect software WebGL renderers & register explicit webglcontextlost / webglcontextrestored handlers
  const handleCanvasCreated = useCallback(
    ({ gl }: { gl: THREE.WebGLRenderer }) => {
      contextCleanupRef.current?.();

      const canvas = gl.domElement;
      const onContextLost = (ev: Event) => {
        ev.preventDefault();
        // Release detached canvas listeners immediately before <Canvas> unmounts into 2D fallback
        contextCleanupRef.current?.();
        contextCleanupRef.current = null;
        exportController.cancelAll();
        setPendingCanonicalExport(null);
        setContextLost(true);
      };
      const onContextRestored = () => {
        setContextLost(false);
      };
      canvas.addEventListener('webglcontextlost', onContextLost, false);
      canvas.addEventListener('webglcontextrestored', onContextRestored, false);
      contextCleanupRef.current = () => {
        canvas.removeEventListener('webglcontextlost', onContextLost, false);
        canvas.removeEventListener('webglcontextrestored', onContextRestored, false);
      };

      try {
        const ctx = gl.getContext();
        const ext = ctx.getExtension('WEBGL_debug_renderer_info');
        const rendererStr = String(
          (ext ? ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) : ctx.getParameter(ctx.RENDERER)) ??
            ''
        );
        if (isSoftwareWebGLRendererString(rendererStr)) {
          setIsSoftwareRenderer(true);
          setAutoResolvedQuality('eco');
        }
      } catch {
        // Ignore restricted WebGL debug queries
      }
    },
    [exportController]
  );

  const handleRetryWebGL = useCallback(() => {
    exportController.cancelAll();
    setPendingCanonicalExport(null);
    setExportError(null);
    setContextLost(false);
    setCanvasRemountKey((k) => k + 1);
  }, [exportController]);

  // Active L2 1D porous-anode cross-section field (defaults to S(x) when L2 is active)
  const [selectedL2Field, setSelectedL2Field] = useState<L2FieldKey>('substrate');
  const activeL2Field: L2FieldKey = showcaseDirector?.l2Field ?? selectedL2Field;

  // Bounded procedural PBR texture pool scoped strictly to this <StudioScene> lifecycle
  // Texture resolution automatically capped <= 256px on eco/mobile vs 512px on desktop HQ
  const texturePool = useMemo(
    () => new ProceduralTexturePool(effectiveQuality, 28, isTouchViewport),
    [effectiveQuality, isTouchViewport]
  );
  useEffect(() => {
    return () => {
      texturePool.disposeAll();
    };
  }, [texturePool]);

  const [scaleMetrics, setScaleMetrics] = useState<ScaleBarMetrics>({
    label: '2 cm',
    barWidthPx: 84,
    isMicro: false,
  });

  const isLight = studioTheme === 'light';
  const bgColor = isLight ? '#e8eff7' : '#0c1424';
  const gridCellColor = isLight ? '#cad8e8' : '#1e2c42';
  const gridSectionColor = isLight ? '#9bb4d1' : '#354a68';

  const explodeOverride = showcaseDirector?.explodeAmount;
  const cutawayOverride = showcaseDirector?.cutaway;
  const directorCamPos = showcaseDirector?.cameraPos;
  const directorCamTarget = showcaseDirector?.cameraTarget;
  const overrideMicroEet = showcaseDirector?.overrideMicroEet === true;
  const hideDefaultHud = showcaseDirector?.hideDefaultHud === true;

  // GPU-driven smooth explode tween ref (0 React re-renders during Exploded/Cutaway animation!)
  const targetExplodeFactor =
    explodeOverride !== undefined
      ? THREE.MathUtils.clamp(explodeOverride, 0, 1.5)
      : cameraPreset === 'exploded'
        ? 1
        : 0;
  const explodeAnimRef = useRef<ExplodeAnimState>({
    current: targetExplodeFactor,
    target: targetExplodeFactor,
  });

  const hideFrontWall =
    cutawayOverride !== undefined
      ? cutawayOverride
      : cameraPreset === 'cutaway' || cameraPreset === 'microscope';

  const handleExportError = useCallback((format: HardwareExportFormat, detail: string) => {
    if (!isMountedRef.current) return;
    setExportError({
      format,
      reason: 'export_failed',
      detail,
    });
  }, []);

  const handleClearExportError = useCallback(() => {
    setExportError(null);
  }, []);

  const triggerCanonicalHardwareExport = useCallback(
    (format: HardwareExportFormat) => {
      if (contextLost) {
        setExportError({
          format,
          reason: 'context_lost',
          detail: copy.exportErrorContextLost,
        });
        return;
      }
      // Lock concurrent export clicks while an export is already in flight (#51)
      if (exportController.isInFlight()) return;

      const remountRequired = needsCanonicalExportRemount({
        hideFrontWall,
        targetExplodeFactor,
        currentExplodeFactor: explodeAnimRef.current.current,
        overrideMicroEet,
      });

      const topologyAtClick = config.topology;
      const filename = `mfc-lab-${topologyAtClick}.${format}`;
      const sceneUnitsPerMeter =
        topologyAtClick === 'dual-chamber-hcell'
          ? DUAL_CHAMBER_SCENE_SCALE_UNITS_PER_M
          : AIR_CATHODE_SCENE_SCALE_UNITS_PER_M;

      const liveGroup = exportGroupRef.current;
      if (!remountRequired && liveGroup && liveGroup.parent !== null) {
        // Synchronously freeze hardware geometry + metadata BEFORE awaiting dynamic exporter import (#51)
        exportController.startAssembledExport({
          format,
          topology: topologyAtClick,
          root: liveGroup,
          filename,
          units: 'mm',
          sceneUnitsPerMeter,
          isMounted: () => isMountedRef.current,
          onClearError: handleClearExportError,
          onError: handleExportError,
        });
        return;
      }

      const id = exportController.beginCanonicalRemountExport(handleClearExportError);
      if (id === null) return;

      setPendingCanonicalExport({
        id,
        format,
        topology: topologyAtClick,
        filename,
        sceneUnitsPerMeter,
        config: cloneConfig(config),
        snapshot,
        studioTheme,
        quality: effectiveQuality,
        locale: activeLocale,
      });
    },
    [
      config,
      snapshot,
      contextLost,
      copy.exportErrorContextLost,
      exportController,
      hideFrontWall,
      overrideMicroEet,
      targetExplodeFactor,
      studioTheme,
      effectiveQuality,
      activeLocale,
      handleClearExportError,
      handleExportError,
    ]
  );

  const handleCanonicalExportComplete = useCallback((exportId: number) => {
    setPendingCanonicalExport((prev) => (prev?.id === exportId ? null : prev));
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      exportSTL: () => {
        triggerCanonicalHardwareExport('stl');
      },
      exportOBJ: () => {
        triggerCanonicalHardwareExport('obj');
      },
      exportHardware: (format: HardwareExportFormat) => {
        triggerCanonicalHardwareExport(format);
      },
      resetCamera: () => {
        setInternalResetCount((c) => c + 1);
      },
    }),
    [triggerCanonicalHardwareExport]
  );

  const { floorY, reactorScale, macroScaleStatus } = useMemo(() => {
    const layout =
      config.topology === 'air-cathode-mfc'
        ? computeAirCathodeLayout(config, cameraPreset, explodeOverride)
        : computeDualChamberLayout(config, cameraPreset, explodeOverride);
    return {
      floorY: layout.floorY,
      reactorScale: layout.scale,
      macroScaleStatus: layout.scaleStatus,
    };
  }, [config, cameraPreset, explodeOverride]);

  const cameraPose = useMemo<CameraPose>(() => {
    const base = computeCameraPose(config, cameraPreset, explodeOverride);
    if (directorCamPos || directorCamTarget) {
      return {
        pos: directorCamPos ?? base.pos,
        target: directorCamTarget ?? base.target,
      };
    }
    return base;
  }, [config, cameraPreset, explodeOverride, directorCamPos, directorCamTarget]);

  const directorCamKey = `${directorCamPos ? directorCamPos.join(',') : ''}|${directorCamTarget ? directorCamTarget.join(',') : ''}`;
  const cameraTriggerKey = `${cameraPreset}|${config.topology}|${resetCounter + internalResetCount}|${directorCamKey}`;

  // Discrete settled shadow layout key (NEVER busted at 60 Hz during explode transitions!)
  const shadowLayoutKey = [
    config.topology,
    cameraPreset,
    config.anodeMaterialId,
    config.customAnodeProfile?.revisionId ?? '',
    config.geometry.shape,
    config.geometry.widthM,
    config.geometry.heightM,
    config.geometry.depthM,
    config.anodeAreaM2,
    config.cathodeAreaM2,
    config.anodeThicknessM,
    config.gapConvention,
    config.anodeCollectorGeometry,
    config.electrodeSpacingM,
    studioTheme,
    targetExplodeFactor > 0.05 ? 'exp' : 'std',
  ].join('|');

  const dprRange: [number, number] =
    effectiveQuality === 'eco' ? [1, 1] : effectiveQuality === 'balanced' ? [1, 1.5] : [1, 2];
  const shadowSize = effectiveQuality === 'balanced' ? 512 : 1024;
  const envResolution = effectiveQuality === 'eco' ? 64 : 128;

  // Demand-driven animation gate: ZERO GPU frames rendered when static/zero-activity/off-screen/hidden/reducedMotion
  const autoOrbitSpeed = showcaseDirector?.autoOrbitSpeed ?? 0;
  const hasLiveSceneAnimation = overrideMicroEet
    ? snapshot.outputs.currentDensityApm2 > 1e-6 || autoOrbitSpeed !== 0
    : flowActivity.hasAnyActiveAnimation || autoOrbitSpeed !== 0;
  const canInvalidate = shouldInvalidateDemandScene({
    contextLost,
    isTabVisible,
    isCanvasVisible,
  });
  const needsContinuousFrames = canInvalidate && !reducedMotion && hasLiveSceneAnimation;
  const targetFrameIntervalMs = resolveTargetFrameIntervalMs(
    effectiveQuality,
    isSoftwareRenderer
  );

  // Single invalidation signature to wake demand-driven rendering whenever any visual state updates
  const invalidationKey = [
    config.topology,
    config.fidelity,
    config.anodeMaterialId,
    config.customAnodeProfile?.revisionId ?? '',
    config.cathodeMaterialId,
    config.customCathodeProfile?.revisionId ?? '',
    config.catalystLoadingMgPerCm2 ?? '',
    config.membraneMaterialId,
    config.membraneThicknessM ?? '',
    config.gdlId,
    config.geometry.shape,
    config.geometry.widthM,
    config.geometry.heightM,
    config.geometry.depthM,
    config.gapConvention,
    config.anodeThicknessM,
    config.electrodeSpacingM,
    config.anodeAreaM2,
    config.cathodeAreaM2,
    config.externalResistanceOhm,
    config.flowRateM3PerS,
    snapshot.state.timeS,
    snapshot.outputs.voltageV.toFixed(4),
    snapshot.biofilmCoverage.toFixed(3),
    cameraPreset,
    normalizedVisualMode,
    studioTheme,
    selectedPart ?? '',
    hoveredPart ?? '',
    highlightedDimension ?? '',
    activeL2Field,
    effectiveQuality,
    overrideMicroEet ? 1 : 0,
    cutawayOverride === undefined ? '' : cutawayOverride ? 1 : 0,
    targetExplodeFactor.toFixed(2),
    activeLocale,
  ].join('|');

  const resolvedAnodeMat = resolveAnodeMaterial(config);
  const anodeMat = resolvedAnodeMat.record;
  const effectiveAnodeThicknessM = resolveAnodeThickness(
    config,
    resolvedAnodeMat
  ).effectiveThicknessM;
  const localizedAnodeName =
    dict.research.materialLabels.anodes[config.anodeMaterialId]?.name ?? anodeMat.name;
  const hasL2Profile = config.fidelity === 'L2' && snapshot.l2Profile !== null;
  const activeFieldMeta = useMemo(() => {
    if (!hasL2Profile || !snapshot.l2Profile || activeL2Field === 'off') return null;
    return extractL2FieldMeta(
      snapshot.l2Profile,
      activeL2Field as ActiveL2FieldKey,
      activeLocale
    );
  }, [hasL2Profile, snapshot.l2Profile, activeL2Field, activeLocale]);

  const activeZoneMetrics = useMemo(
    () => (hasL2Profile ? computeL2ActiveZoneMetrics(snapshot.l2Profile) : null),
    [hasL2Profile, snapshot.l2Profile]
  );

  // Accurate top-left badge reflecting live fidelity, state, and localized anode material
  const fidelityBadgeText = useMemo(() => {
    const fidLabel =
      config.fidelity === 'L2'
        ? `${copy.fidelityL2Prefix} (N=${snapshot.l2Profile?.meshNodes ?? 40})`
        : config.fidelity === 'L0'
          ? copy.fidelityL0
          : copy.fidelityL1;

    if (snapshot.snapshotKind === 'experiment') {
      const days = snapshot.state.timeS / 86400;
      return `${copy.experimentDayPrefix} ${formatLocaleFixed(days, 1, activeLocale)} · ${fidLabel} (${formatLocaleFixed(snapshot.biofilmCoverage * 100, 0, activeLocale)}%)`;
    }

    if (config.fidelity === 'L0') {
      return `${copy.liveReference} · ${fidLabel}`;
    }
    return `${copy.liveReference} · ${fidLabel} · ${localizedAnodeName}`;
  }, [
    config.fidelity,
    snapshot.snapshotKind,
    snapshot.state.timeS,
    snapshot.biofilmCoverage,
    snapshot.l2Profile?.meshNodes,
    copy,
    activeLocale,
    localizedAnodeName,
  ]);

  const touchScrollLocked = isTouchViewport && !hideDefaultHud && !touchOrbitUnlocked;
  const ecoLightBoost = effectiveQuality === 'eco' ? 0.22 : 0;

  const hoveredLabel = hoveredPart ? dict.reactorParts[hoveredPart] : null;
  const displayedEffectiveSpacingM = resolveDisplayedEffectiveSpacingM(config).effectiveGapM;

  // Sync canvas touch-action attribute alongside CSS class (overrides OrbitControls connect default cleanly)
  useEffect(() => {
    const canvas = rootContainerRef.current?.querySelector('canvas');
    if (canvas) {
      canvas.style.setProperty('touch-action', touchScrollLocked ? 'pan-y' : 'none');
    }
  }, [touchScrollLocked, canvasRemountKey, contextLost]);

  return (
    <div
      ref={rootContainerRef}
      data-sync-status={syncStatus}
      data-visual-mode={normalizedVisualMode}
      className={[
        'studio-scene-root',
        isLight ? 'theme-light' : 'theme-dark',
        hoveredPart ? 'is-part-hovered' : '',
        touchScrollLocked ? 'touch-scroll-locked' : '',
        effectiveQuality === 'eco' || isSoftwareRenderer ? 'is-eco-mode' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {/* Responsive Non-Colliding Top HUD Row (compact accessible settings popover; zero L1 clutter badge) */}
      {!hideDefaultHud && (
        <StudioTopBarHud
          fidelity={config.fidelity}
          fidelityBadgeText={fidelityBadgeText}
          hasL2Profile={hasL2Profile}
          syncStatus={syncStatus}
          syncError={syncError}
          needsWorkerRestart={needsWorkerRestart}
          onRetrySync={onRetrySync}
          exportError={exportError}
          onRetryExport={triggerCanonicalHardwareExport}
          onDismissExportError={handleClearExportError}
          activePref={activePref}
          effectiveQuality={effectiveQuality}
          onQualityChange={handleQualityChange}
          locale={activeLocale}
        />
      )}

      {/* Interactive Geometry Dimension Highlight Readout (#63/#60) */}
      {!hideDefaultHud && !contextLost && !overrideMicroEet && highlightedDimension && (
        <DimensionHighlightHud
          config={config}
          highlightedDimension={highlightedDimension}
          locale={activeLocale}
          macroScaleStatus={macroScaleStatus}
        />
      )}

      {/* Lightweight Floating 3D Part Hover Discovery Chip */}
      {!hideDefaultHud && !contextLost && hoveredLabel && (
        <div className="studio-hover-chip" data-testid="studio-hover-chip" role="status">
          <strong>{hoveredLabel}</strong>
          <span>· {copy.hoverInspectHint}</span>
        </div>
      )}

      {/* Mobile Touch 3D Orbit vs Vertical Page Scroll Toggle (coarse pointer / <= 899px only) */}
      {!hideDefaultHud && !contextLost && isTouchViewport && (
        <button
          type="button"
          className={`studio-touch-orbit-btn ${touchOrbitUnlocked ? 'is-unlocked' : ''}`}
          data-testid="mobile-3d-orbit-toggle"
          aria-pressed={touchOrbitUnlocked}
          aria-label={copy.touchOrbitAria}
          onClick={() => setTouchOrbitUnlocked((prev) => !prev)}
        >
          <span aria-hidden="true">{touchOrbitUnlocked ? '↕' : '↻'}</span>
          <span>{touchOrbitUnlocked ? copy.touchScrollEnable : copy.touchOrbitEnable}</span>
        </button>
      )}

      {/* Bottom-Left Stack: Live Computed L2 Field HUD (L2 only!) + Dynamic Physical Scale Bar */}
      {!hideDefaultHud && !contextLost && (
        <div className="studio-bottomleft-stack">
          {hasL2Profile && snapshot.l2Profile && (
            <div className="studio-l2-hud" data-testid="l2-field-hud">
              <div className="studio-l2-header">
                <span className="studio-l2-badge">{copy.l2HudTitle}</span>
                <span className="studio-l2-nodes">N={snapshot.l2Profile.meshNodes}</span>
              </div>

              <div
                className="studio-l2-pills"
                role="group"
                aria-label={copy.l2FieldSelectorAria}
              >
                {L2_FIELD_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    className={`studio-l2-pill ${activeL2Field === opt.key ? 'active' : ''}`}
                    aria-pressed={activeL2Field === opt.key}
                    data-l2-field={opt.key}
                    onClick={() => setSelectedL2Field(opt.key)}
                  >
                    {opt.key === 'off' ? copy.l2Off : opt.label}
                  </button>
                ))}
              </div>

              {activeFieldMeta && (
                <div className="studio-l2-colorbar-wrap">
                  <div
                    className="studio-l2-colorbar"
                    style={{ background: buildColormapCssGradient(activeFieldMeta.key) }}
                  />
                  <div className="studio-l2-scale-row">
                    <span>{activeFieldMeta.formatValue(activeFieldMeta.min)}</span>
                    <span className="studio-l2-field-name">
                      {activeLocale === 'pl' ? activeFieldMeta.titlePl : activeFieldMeta.titleEn} [
                      {activeFieldMeta.unit}]
                    </span>
                    <span>{activeFieldMeta.formatValue(activeFieldMeta.max)}</span>
                  </div>
                  <div className="studio-l2-axis-hint">
                    <span>x=0 ({copy.l2Collector})</span>
                    <span>
                      x=L<sub>a</sub> (
                      {formatLocaleFixed(
                        effectiveAnodeThicknessM * 1000,
                        effectiveAnodeThicknessM * 1000 < 1 ? 2 : 1,
                        activeLocale
                      )}{' '}
                      mm)
                    </span>
                  </div>
                  {activeZoneMetrics && (
                    <div className="studio-l2-active-zone" data-testid="l2-active-zone-readout">
                      <span className="studio-l2-zone-dot" aria-hidden="true" />
                      <span>
                        {copy.l2ActiveZoneLabel}:{' '}
                        <strong>
                          {formatLocaleFixed(activeZoneMetrics.activeDepthMm, 2, activeLocale)} mm
                        </strong>{' '}
                        · {copy.l2AnoxicLabel}{' '}
                        <strong>
                          {formatLocaleFixed(activeZoneMetrics.anoxicFraction * 100, 0, activeLocale)}%
                        </strong>
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <DimensionScaleHud
            metrics={scaleMetrics}
            anodeThicknessMm={effectiveAnodeThicknessM * 1000}
            spacingCm={displayedEffectiveSpacingM * 100}
            biofilmThicknessUm={snapshot.biofilmThicknessUm}
            biofilmCoverage={snapshot.biofilmCoverage}
            locale={activeLocale}
            macroScaleStatus={macroScaleStatus}
          />
        </div>
      )}

      {/* Graceful Automatic 2D Fallback + Retry 3D Button on WebGL Context Loss */}
      {contextLost ? (
        <div className="studio-context-lost-wrap" data-testid="webgl-context-lost-fallback">
          <div className="studio-context-lost-banner" role="alert">
            <div className="studio-context-lost-text">
              <strong>{copy.contextLostTitle}</strong>
              <span>{copy.contextLostBody}</span>
            </div>
            <button
              type="button"
              className="studio-retry-btn"
              data-testid="retry-webgl-btn"
              onClick={handleRetryWebGL}
            >
              {copy.retry3dBtn}
            </button>
          </div>
          <Reactor2DFallback
            config={config}
            snapshot={snapshot}
            studioTheme={studioTheme}
            selectedPart={selectedPart}
            onSelectPart={onSelectPart}
            t={dict}
            visualMode={normalizedVisualMode}
            highlightedDimension={highlightedDimension}
            syncStatus={syncStatus}
            syncError={syncError}
            needsWorkerRestart={needsWorkerRestart}
            onRetrySync={onRetrySync}
            hideSyncBadge={hideDefaultHud}
          />
        </div>
      ) : (
        <Canvas
          key={canvasRemountKey}
          frameloop="demand"
          shadows={effectiveQuality !== 'eco'}
          dpr={dprRange}
          onCreated={handleCanvasCreated}
          gl={{
            antialias: effectiveQuality !== 'eco',
            powerPreference: effectiveQuality === 'eco' ? 'low-power' : 'high-performance',
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: isLight ? 1.12 : 1.1,
          }}
          camera={{ position: INITIAL_CAMERA_POS, fov: 39 }}
        >
          <color attach="background" args={[bgColor]} />
          <fog attach="fog" args={[bgColor, 11.5, 24]} />

          {/* Calibrated 3-point museum studio lighting (boosted cleanly in Eco when PMREM Env is off) */}
          <ambientLight intensity={(isLight ? 0.58 : 0.48) + ecoLightBoost} />
          <hemisphereLight
            args={[
              isLight ? '#f8fbff' : '#dbe7f5',
              isLight ? '#b8c7d9' : '#26344a',
              (isLight ? 0.58 : 0.52) + ecoLightBoost * 0.9,
            ]}
          />
          <directionalLight
            position={[5.2, 7.8, 5.4]}
            intensity={(isLight ? 1.52 : 1.48) + ecoLightBoost * 0.6}
            color="#fffdf8"
            castShadow={effectiveQuality !== 'eco'}
            shadow-mapSize-width={shadowSize}
            shadow-mapSize-height={shadowSize}
            shadow-bias={-0.0004}
          />
          <directionalLight
            position={[-4.8, 4.2, -3.6]}
            intensity={(isLight ? 0.68 : 0.66) + ecoLightBoost * 0.5}
            color="#cfe5ff"
          />
          <directionalLight
            position={[0.5, 1.8, 6.2]}
            intensity={(isLight ? 0.46 : 0.48) + ecoLightBoost * 0.5}
            color="#e8f1fb"
          />

          {/* Offline procedural HDRI softbox environment (skipped in Eco / Software for fast CPU rendering) */}
          {effectiveQuality !== 'eco' && (
            <StudioEnvironment theme={studioTheme} resolution={envResolution} />
          )}

          {/* Exportable Parametric Reactor Hardware Group (declaratively hidden during Micro-EET view!) */}
          <group ref={exportGroupRef} visible={!overrideMicroEet}>
            {config.topology === 'air-cathode-mfc' ? (
              <AirCathodeAssembly
                config={config}
                snapshot={snapshot}
                cameraPreset={cameraPreset}
                visualMode={normalizedVisualMode}
                studioTheme={studioTheme}
                selectedPart={selectedPart}
                hoveredPart={hoveredPart}
                onSelectPart={onSelectPart}
                onHoverPart={setHoveredPart}
                texturePool={texturePool}
                quality={effectiveQuality}
                activeL2Field={activeL2Field}
                explodeOverride={explodeOverride}
                explodeAnimRef={explodeAnimRef}
                cutawayOverride={cutawayOverride}
                reducedMotion={reducedMotion}
                locale={activeLocale}
              />
            ) : (
              <DualChamberAssembly
                config={config}
                snapshot={snapshot}
                cameraPreset={cameraPreset}
                visualMode={normalizedVisualMode}
                studioTheme={studioTheme}
                selectedPart={selectedPart}
                hoveredPart={hoveredPart}
                onSelectPart={onSelectPart}
                onHoverPart={setHoveredPart}
                texturePool={texturePool}
                quality={effectiveQuality}
                activeL2Field={activeL2Field}
                explodeOverride={explodeOverride}
                explodeAnimRef={explodeAnimRef}
                cutawayOverride={cutawayOverride}
                reducedMotion={reducedMotion}
                locale={activeLocale}
              />
            )}
          </group>

          {/* Interactive 3D Dimension Highlight Arrows & Witness Lines (strictly outside export group & excluded from CAD export) */}
          {!overrideMicroEet && highlightedDimension && (
            <DimensionHighlight3D
              config={config}
              highlightedDimension={highlightedDimension}
              cameraPreset={cameraPreset}
              explodeOverride={explodeOverride}
              studioTheme={studioTheme}
            />
          )}

          {/* Transient layer-2 canonical assembled hardware mount for cutaway/exploded STL/OBJ export (#42, #51) */}
          {pendingCanonicalExport && (
            <CanonicalExportMount
              key={pendingCanonicalExport.id}
              request={pendingCanonicalExport}
              texturePool={texturePool}
              exportController={exportController}
              onError={handleExportError}
              onComplete={handleCanonicalExportComplete}
            />
          )}

          {/* Optional Wave 2 Showcase Mode 3D annotations/callouts rendered in the exact same <Canvas> */}
          {showcaseDirector?.extraSceneChildren ?? null}

          {/* Studio benchtop calibration grid + contact shadows */}
          <Grid
            position={[0, floorY, 0]}
            args={[20, 20]}
            cellSize={0.5}
            cellThickness={0.55}
            cellColor={gridCellColor}
            sectionSize={2.0}
            sectionThickness={1.0}
            sectionColor={gridSectionColor}
            fadeDistance={16}
            fadeStrength={1.2}
          />
          {effectiveQuality !== 'eco' && !overrideMicroEet && (
            <StudioContactShadows floorY={floorY} isLight={isLight} layoutKey={shadowLayoutKey} />
          )}

          <DemandFrameScheduler
            needsContinuousFrames={needsContinuousFrames}
            canInvalidate={canInvalidate}
            targetIntervalMs={targetFrameIntervalMs}
            isSoftwareRenderer={isSoftwareRenderer}
            autoAdaptEnabled={activePref === 'auto'}
            currentQuality={effectiveQuality}
            onStepDownQuality={handleStepDownQuality}
            explodeAnimRef={explodeAnimRef}
            targetExplode={targetExplodeFactor}
            reducedMotion={reducedMotion}
            invalidationKey={invalidationKey}
          />

          <CameraScaleProbe
            reactorScaleUnitsPerM={reactorScale}
            targetVec={cameraPose.target}
            cameraPreset={cameraPreset}
            biofilmThicknessUm={snapshot.biofilmThicknessUm}
            onScaleChange={setScaleMetrics}
            locale={activeLocale}
            isSchematicMicroEet={overrideMicroEet}
            macroScaleStatus={macroScaleStatus}
          />

          <CameraRig
            pose={cameraPose}
            triggerKey={cameraTriggerKey}
            autoOrbitSpeed={autoOrbitSpeed}
            reducedMotion={reducedMotion}
            touchScrollLocked={touchScrollLocked}
          />
        </Canvas>
      )}
    </div>
  );
});
