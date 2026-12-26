import { useEffect, useMemo, useRef, useState } from 'react';
import type { CustomCathodeProfileRevision } from '../../data/catalogs/customComponents.ts';
import type { CustomAnodeProfileRevision } from '../../data/catalogs/customMaterials.ts';
import { getMicrobe } from '../../data/catalogs/microbes.ts';
import { formatCompactLocaleNumber, formatFixedLocale } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import {
  ALL_SWEEP_PARAMETER_LIST,
  ALL_SWEEP_PARAMETER_SPECS,
  type BatchMatrixCategory,
  type ControlledMatrixResult,
  getBatchMatrixCatalogOptions,
  resolveSweepParameterDomain,
  SWEEP_2D_PRESETS,
  type Sweep1DResult,
  type Sweep2DMetricId,
  type Sweep2DPresetId,
  type Sweep2DResult,
  type SweepAxisId,
  type SweepDynamicHorizonDays,
  type SweepMode,
} from '../../simulation/sweeps.ts';
import type {
  InoculumConditionId,
  SavedRun,
  SimulationConfig,
  SubstrateType,
} from '../../simulation/types.ts';
import type { UncertaintyAnalysisResult } from '../../simulation/uncertainty.ts';
import { useComputeWorker } from '../../worker/useComputeWorker.ts';
import {
  exportProvenanceJson,
  exportPublicationSvg,
  formatControlledMatrixCsv,
  formatSweep1DCsv,
  formatSweep2DCsv,
  formatUncertaintyCsv,
  triggerFileDownload,
} from '../shared/exportUtils.ts';
import {
  localizeMatrixBaselineDisclosure,
  localizeUncertaintyParamLabel,
} from './researchI18n.ts';
import { RunsCompareTab } from './RunsCompareTab.tsx';
import {
  ControlledMatrixChart,
  type HeatmapPalette,
  type MatrixSortKey,
  SpearmanTornadoChart,
  Sweep1DChart,
  Sweep2DHeatmap,
  UncertaintyRibbonChart,
} from './SweepCharts.tsx';
import { SyncDualReactorCompare } from './SyncDualReactorCompare.tsx';
import { SWEEPS_I18N } from './sweepsI18n.ts';
import './sweeps.css';

export type SweepsSubTabId = 'ab-runs' | 'sweeps' | 'matrix' | 'uncertainty' | 'sync-dual';

export interface SweepsCompareTabProps {
  liveConfig: SimulationConfig;
  isLiveUpdating?: boolean;
  saveDisabled?: boolean;
  customAnodeProfiles?: readonly CustomAnodeProfileRevision[];
  customCathodeProfiles?: readonly CustomCathodeProfileRevision[];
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
  locale: Locale;
}

export const DEFAULT_MATRIX_SELECTIONS: Readonly<Record<BatchMatrixCategory, readonly string[]>> = {
  anode: ['carbon-cloth', 'graphite-brush', 'carbon-felt', 'graphite-plate', 'biochar'],
  cathode: ['pt-c', 'fe-n-c', 'mno2', 'activated-carbon', 'plain-carbon'],
  microbe: [
    'mixed-wastewater-consortium',
    'geobacter_sulfurreducens_pca',
    'shewanella_oneidensis_mr1',
    'rhodoferax_ferrireducens_t118',
  ],
  substrate: ['acetate', 'lactate', 'glucose', 'wastewater'],
};

interface SweepsSessionStore {
  subTab: SweepsSubTabId;
  param1D: SweepAxisId;
  min1DText: string;
  max1DText: string;
  syncedMembraneId: string | null;
  steps1D: number;
  spacing1D: 'linear' | 'log';
  mode1D: SweepMode;
  horizon1D: SweepDynamicHorizonDays;
  inoculum1D: InoculumConditionId;
  includePeak1D: boolean;
  sweep1DResult: Sweep1DResult<SweepAxisId> | null;
  activePreset2D: Sweep2DPresetId;
  xParam2D: SweepAxisId;
  yParam2D: SweepAxisId;
  metric2D: Sweep2DMetricId;
  gridSize2D: number;
  palette2D: HeatmapPalette;
  sweep2DResult: Sweep2DResult<SweepAxisId, SweepAxisId> | null;
  matrixCategory: BatchMatrixCategory;
  selectedMatrixIds: string[];
  matrixIncludeDynamic: boolean;
  matrixHorizon: SweepDynamicHorizonDays;
  matrixSortBy: MatrixSortKey;
  matrixResult: ControlledMatrixResult | null;
  uncSamples: number;
  uncSeed: number;
  uncIncludeRibbon: boolean;
  uncResult: UncertaintyAnalysisResult | null;
}

function createInitialSweepsStore(): SweepsSessionStore {
  const defaultSpec = ALL_SWEEP_PARAMETER_SPECS.electrodeSpacingM;
  return {
    subTab: 'ab-runs',
    param1D: 'electrodeSpacingM',
    min1DText: String(Number(defaultSpec.toDisplay(defaultSpec.defaultMin).toPrecision(4))),
    max1DText: String(Number(defaultSpec.toDisplay(defaultSpec.defaultMax).toPrecision(4))),
    syncedMembraneId: null,
    steps1D: 17,
    spacing1D: 'linear',
    mode1D: 'reference',
    horizon1D: 14,
    inoculum1D: 'fresh',
    includePeak1D: true,
    sweep1DResult: null,
    activePreset2D: 'spacing_x_anode_thickness',
    xParam2D: 'electrodeSpacingM',
    yParam2D: 'anodeThicknessM',
    metric2D: 'powerDensityMWPerM2',
    gridSize2D: 9,
    palette2D: 'viridis',
    sweep2DResult: null,
    matrixCategory: 'anode',
    selectedMatrixIds: [...DEFAULT_MATRIX_SELECTIONS.anode],
    matrixIncludeDynamic: false,
    matrixHorizon: 30,
    matrixSortBy: 'fixedPower',
    matrixResult: null,
    uncSamples: 64,
    uncSeed: 42,
    uncIncludeRibbon: true,
    uncResult: null,
  };
}

let sweepsSessionStore: SweepsSessionStore = createInitialSweepsStore();

export function resetSweepsSessionStore(): void {
  sweepsSessionStore = createInitialSweepsStore();
}

export function SweepsCompareTab({
  liveConfig,
  isLiveUpdating = false,
  saveDisabled,
  customAnodeProfiles = [],
  customCathodeProfiles = [],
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
  locale,
}: SweepsCompareTabProps) {
  const dict = SWEEPS_I18N[locale];
  /** Localized display name for a matrix candidate (stable catalogue IDs, data unchanged). */
  const matrixItemName = (category: BatchMatrixCategory, id: string, fallback: string): string => {
    if (category === 'anode') return t.research.materialLabels.anodes[id]?.name ?? fallback;
    if (category === 'cathode') return t.research.materialLabels.cathodes[id]?.name ?? fallback;
    if (category === 'substrate') {
      return t.parameters.substrates[id as SubstrateType] ?? fallback;
    }
    return fallback;
  };
  const compute = useComputeWorker();
  const [subTab, setSubTab] = useState<SweepsSubTabId>(() => sweepsSessionStore.subTab);

  // --- 1D Sweep State (persisted in session store across Research tab switches) ---
  const [param1D, setParam1D] = useState<SweepAxisId>(() => sweepsSessionStore.param1D);
  const [min1DText, setMin1DText] = useState<string>(() => sweepsSessionStore.min1DText);
  const [max1DText, setMax1DText] = useState<string>(() => sweepsSessionStore.max1DText);
  const [syncedMembraneId, setSyncedMembraneId] = useState<string | null>(
    () => sweepsSessionStore.syncedMembraneId
  );
  const [steps1D, setSteps1D] = useState<number>(() => sweepsSessionStore.steps1D);
  const [spacing1D, setSpacing1D] = useState<'linear' | 'log'>(() => sweepsSessionStore.spacing1D);
  const [mode1D, setMode1D] = useState<SweepMode>(() => sweepsSessionStore.mode1D);
  const [horizon1D, setHorizon1D] = useState<SweepDynamicHorizonDays>(
    () => sweepsSessionStore.horizon1D
  );
  const [inoculum1D, setInoculum1D] = useState<InoculumConditionId>(
    () => sweepsSessionStore.inoculum1D
  );
  const [includePeak1D, setIncludePeak1D] = useState<boolean>(
    () => sweepsSessionStore.includePeak1D
  );
  const [sweep1DResult, setSweep1DResult] = useState<Sweep1DResult<SweepAxisId> | null>(
    () => sweepsSessionStore.sweep1DResult
  );
  const svg1DRef = useRef<SVGSVGElement>(null);

  // --- 2D Heatmap State ---
  const [activePreset2D, setActivePreset2D] = useState<Sweep2DPresetId>(
    () => sweepsSessionStore.activePreset2D
  );
  const [xParam2D, setXParam2D] = useState<SweepAxisId>(() => sweepsSessionStore.xParam2D);
  const [yParam2D, setYParam2D] = useState<SweepAxisId>(() => sweepsSessionStore.yParam2D);
  const [metric2D, setMetric2D] = useState<Sweep2DMetricId>(() => sweepsSessionStore.metric2D);
  const [gridSize2D, setGridSize2D] = useState<number>(() => sweepsSessionStore.gridSize2D);
  const [palette2D, setPalette2D] = useState<HeatmapPalette>(() => sweepsSessionStore.palette2D);
  const [sweep2DResult, setSweep2DResult] = useState<Sweep2DResult<SweepAxisId, SweepAxisId> | null>(
    () => sweepsSessionStore.sweep2DResult
  );
  const svg2DRef = useRef<SVGSVGElement>(null);

  // --- Controlled Batch Matrix State ---
  const [matrixCategory, setMatrixCategory] = useState<BatchMatrixCategory>(
    () => sweepsSessionStore.matrixCategory
  );
  const [selectedMatrixIds, setSelectedMatrixIds] = useState<string[]>(() => [
    ...sweepsSessionStore.selectedMatrixIds,
  ]);
  const [matrixIncludeDynamic, setMatrixIncludeDynamic] = useState<boolean>(
    () => sweepsSessionStore.matrixIncludeDynamic
  );
  const [matrixHorizon, setMatrixHorizon] = useState<SweepDynamicHorizonDays>(
    () => sweepsSessionStore.matrixHorizon
  );
  const [matrixSortBy, setMatrixSortBy] = useState<MatrixSortKey>(
    () => sweepsSessionStore.matrixSortBy
  );
  const [matrixResult, setMatrixResult] = useState<ControlledMatrixResult | null>(
    () => sweepsSessionStore.matrixResult
  );
  const svgMatrixRef = useRef<SVGSVGElement>(null);

  // --- Sourced Uncertainty State ---
  const [uncSamples, setUncSamples] = useState<number>(() => sweepsSessionStore.uncSamples);
  const [uncSeed, setUncSeed] = useState<number>(() => sweepsSessionStore.uncSeed);
  const [uncIncludeRibbon, setUncIncludeRibbon] = useState<boolean>(
    () => sweepsSessionStore.uncIncludeRibbon
  );
  const [uncResult, setUncResult] = useState<UncertaintyAnalysisResult | null>(
    () => sweepsSessionStore.uncResult
  );
  const svgRibbonRef = useRef<SVGSVGElement>(null);
  const svgSpearmanRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    sweepsSessionStore = {
      subTab,
      param1D,
      min1DText,
      max1DText,
      syncedMembraneId,
      steps1D,
      spacing1D,
      mode1D,
      horizon1D,
      inoculum1D,
      includePeak1D,
      sweep1DResult,
      activePreset2D,
      xParam2D,
      yParam2D,
      metric2D,
      gridSize2D,
      palette2D,
      sweep2DResult,
      matrixCategory,
      selectedMatrixIds,
      matrixIncludeDynamic,
      matrixHorizon,
      matrixSortBy,
      matrixResult,
      uncSamples,
      uncSeed,
      uncIncludeRibbon,
      uncResult,
    };
  }, [
    subTab,
    param1D,
    min1DText,
    max1DText,
    syncedMembraneId,
    steps1D,
    spacing1D,
    mode1D,
    horizon1D,
    inoculum1D,
    includePeak1D,
    sweep1DResult,
    activePreset2D,
    xParam2D,
    yParam2D,
    metric2D,
    gridSize2D,
    palette2D,
    sweep2DResult,
    matrixCategory,
    selectedMatrixIds,
    matrixIncludeDynamic,
    matrixHorizon,
    matrixSortBy,
    matrixResult,
    uncSamples,
    uncSeed,
    uncIncludeRibbon,
    uncResult,
  ]);

  const spec1D = ALL_SWEEP_PARAMETER_SPECS[param1D];
  const domain1D = useMemo(
    () => resolveSweepParameterDomain(liveConfig, param1D),
    [liveConfig, param1D]
  );

  // Keep membraneThicknessM / anodeThicknessM input bounds & display units synced when active material changes
  const syncedAxisKey = `${liveConfig.membraneMaterialId}|${liveConfig.anodeMaterialId}|${liveConfig.customAnodeProfile?.revisionId ?? ''}`;
  if (syncedMembraneId !== syncedAxisKey) {
    setSyncedMembraneId(syncedAxisKey);
    if (param1D === 'membraneThicknessM' || param1D === 'anodeThicknessM') {
      const nextDomain = resolveSweepParameterDomain(liveConfig, param1D);
      if (nextDomain.adjustable) {
        setMin1DText(String(Number(nextDomain.toDisplay(nextDomain.min).toPrecision(4))));
        setMax1DText(String(Number(nextDomain.toDisplay(nextDomain.max).toPrecision(4))));
      }
    }
  }

  const sweep1DBoundsCheck = useMemo(() => {
    if (!domain1D.adjustable) {
      return {
        valid: false,
        minVal: Number.NaN,
        maxVal: Number.NaN,
        error:
          param1D === 'anodeThicknessM'
            ? dict.common.axisUnavailableAnode
            : dict.common.axisUnavailableSeparator,
      };
    }
    const minStr = min1DText.trim().replace(',', '.');
    const maxStr = max1DText.trim().replace(',', '.');
    if (minStr.length === 0 || maxStr.length === 0) {
      return { valid: false, minVal: Number.NaN, maxVal: Number.NaN, error: dict.common.invalidBoundsEmpty };
    }
    const minVal = Number(minStr);
    const maxVal = Number(maxStr);
    if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
      return { valid: false, minVal, maxVal, error: dict.common.invalidBoundsEmpty };
    }
    if (minVal >= maxVal) {
      return { valid: false, minVal, maxVal, error: dict.common.invalidBoundsOrder };
    }
    if (spacing1D === 'log' && (minVal <= 0 || maxVal <= 0)) {
      return { valid: false, minVal, maxVal, error: dict.common.invalidBoundsLog };
    }
    const minSi = domain1D.fromDisplay(minVal);
    const maxSi = domain1D.fromDisplay(maxVal);
    const boundLo = Math.max(spec1D.hardMin, domain1D.min);
    const boundHi = Math.min(spec1D.hardMax, domain1D.max);
    const tol = Math.max(1e-9, Math.abs(boundHi - boundLo) * 1e-6);
    if (minSi < boundLo - tol || maxSi > boundHi + tol) {
      const loDisp = formatCompactLocaleNumber(domain1D.toDisplay(boundLo), locale);
      const hiDisp = formatCompactLocaleNumber(domain1D.toDisplay(boundHi), locale);
      return {
        valid: false,
        minVal,
        maxVal,
        error: dict.common.invalidBoundsDomain
          .replace('{min}', loDisp)
          .replace('{max}', hiDisp)
          .replace('{unit}', domain1D.displayUnit),
      };
    }
    return { valid: true, minVal, maxVal, error: null };
  }, [min1DText, max1DText, spacing1D, spec1D, domain1D, param1D, dict.common, locale]);

  const handleParam1DChange = (nextId: SweepAxisId) => {
    const spec = ALL_SWEEP_PARAMETER_SPECS[nextId];
    const nextDomain = resolveSweepParameterDomain(liveConfig, nextId);
    const useDomainBounds =
      (nextId === 'membraneThicknessM' || nextId === 'anodeThicknessM') && nextDomain.adjustable;
    const lo = useDomainBounds ? nextDomain.min : spec.defaultMin;
    const hi = useDomainBounds ? nextDomain.max : spec.defaultMax;
    setParam1D(nextId);
    setMin1DText(String(Number(nextDomain.toDisplay(lo).toPrecision(4))));
    setMax1DText(String(Number(nextDomain.toDisplay(hi).toPrecision(4))));
    setSpacing1D(spec.recommendedSpacing);
  };

  const handleRunSweep1D = () => {
    if (!sweep1DBoundsCheck.valid) return;
    compute.runSweep1D(
      {
        baseConfig: liveConfig,
        parameterId: param1D,
        min: domain1D.fromDisplay(sweep1DBoundsCheck.minVal),
        max: domain1D.fromDisplay(sweep1DBoundsCheck.maxVal),
        steps: Math.max(2, Math.min(41, steps1D)),
        spacing: spacing1D,
        mode: mode1D,
        dynamicHorizonDays: horizon1D,
        initialCondition: inoculum1D,
        computePolarization: includePeak1D,
      },
      (res) => setSweep1DResult(res)
    );
  };

  const handleApply2DPreset = (presetId: Sweep2DPresetId) => {
    const preset = SWEEP_2D_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setActivePreset2D(presetId);
    setXParam2D(preset.xParam);
    setYParam2D(preset.yParam);
    setMetric2D(preset.defaultMetric);
  };

  const xDomain2D = useMemo(
    () => resolveSweepParameterDomain(liveConfig, xParam2D),
    [liveConfig, xParam2D]
  );
  const yDomain2D = useMemo(
    () => resolveSweepParameterDomain(liveConfig, yParam2D),
    [liveConfig, yParam2D]
  );
  const sweep2DUnavailableError = !xDomain2D.adjustable
    ? xParam2D === 'anodeThicknessM'
      ? dict.common.axisUnavailableAnode
      : dict.common.axisUnavailableSeparator
    : !yDomain2D.adjustable
      ? yParam2D === 'anodeThicknessM'
        ? dict.common.axisUnavailableAnode
        : dict.common.axisUnavailableSeparator
      : null;

  const handleRunSweep2D = () => {
    if (sweep2DUnavailableError) return;
    const preset = SWEEP_2D_PRESETS.find((p) => p.id === activePreset2D);
    const xSpec = ALL_SWEEP_PARAMETER_SPECS[xParam2D];
    const ySpec = ALL_SWEEP_PARAMETER_SPECS[yParam2D];
    const usePresetBounds = preset && preset.xParam === xParam2D && preset.yParam === yParam2D;
    const n = Math.max(2, Math.min(15, gridSize2D));
    const xMin =
      xParam2D === 'membraneThicknessM'
        ? xDomain2D.min
        : usePresetBounds
          ? preset.xMin
          : xSpec.defaultMin;
    const xMax =
      xParam2D === 'membraneThicknessM'
        ? xDomain2D.max
        : usePresetBounds
          ? preset.xMax
          : xSpec.defaultMax;
    const yMin =
      yParam2D === 'membraneThicknessM'
        ? yDomain2D.min
        : usePresetBounds
          ? preset.yMin
          : ySpec.defaultMin;
    const yMax =
      yParam2D === 'membraneThicknessM'
        ? yDomain2D.max
        : usePresetBounds
          ? preset.yMax
          : ySpec.defaultMax;
    compute.runSweep2D(
      {
        baseConfig: liveConfig,
        xParam: xParam2D,
        xMin,
        xMax,
        xSteps: n,
        xSpacing: usePresetBounds ? preset.xSpacing : xSpec.recommendedSpacing,
        yParam: yParam2D,
        yMin,
        yMax,
        ySteps: n,
        ySpacing: usePresetBounds ? preset.ySpacing : ySpec.recommendedSpacing,
        metric: metric2D,
      },
      (res) => setSweep2DResult(res)
    );
  };

  const availableCustomMatrixProfiles = useMemo(() => {
    const byId = new Map<string, CustomAnodeProfileRevision>();
    for (const p of customAnodeProfiles) {
      byId.set(p.profileId, p);
    }
    if (liveConfig.customAnodeProfile) {
      byId.set(liveConfig.customAnodeProfile.profileId, liveConfig.customAnodeProfile);
    }
    return Array.from(byId.values());
  }, [customAnodeProfiles, liveConfig.customAnodeProfile]);

  const availableCustomCathodeMatrixProfiles = useMemo(() => {
    const byId = new Map<string, CustomCathodeProfileRevision>();
    for (const p of customCathodeProfiles) {
      byId.set(p.profileId, p);
    }
    if (liveConfig.customCathodeProfile) {
      byId.set(liveConfig.customCathodeProfile.profileId, liveConfig.customCathodeProfile);
    }
    return Array.from(byId.values());
  }, [customCathodeProfiles, liveConfig.customCathodeProfile]);

  const matrixCatalogOptions = useMemo(() => {
    const baseOpts = getBatchMatrixCatalogOptions(matrixCategory);
    if (matrixCategory === 'anode' && availableCustomMatrixProfiles.length > 0) {
      return [
        ...availableCustomMatrixProfiles.map((p) => ({
          id: p.profileId,
          name: `${p.name} [${dict.matrix.customAnodesTag} · ${p.revisionId}]`,
        })),
        ...baseOpts,
      ];
    }
    if (matrixCategory === 'cathode' && availableCustomCathodeMatrixProfiles.length > 0) {
      const catTag = locale === 'pl' ? 'Własna katoda' : 'Custom cathode';
      return [
        ...availableCustomCathodeMatrixProfiles.map((p) => ({
          id: p.profileId,
          name: `${p.name} [${catTag} · ${p.revisionId}]`,
        })),
        ...baseOpts,
      ];
    }
    return baseOpts;
  }, [
    matrixCategory,
    availableCustomMatrixProfiles,
    availableCustomCathodeMatrixProfiles,
    dict.matrix.customAnodesTag,
    locale,
  ]);

  const handleMatrixCategoryChange = (cat: BatchMatrixCategory) => {
    setMatrixCategory(cat);
    setSelectedMatrixIds([...DEFAULT_MATRIX_SELECTIONS[cat]]);
  };

  const toggleMatrixCandidate = (id: string) => {
    setSelectedMatrixIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((item) => item !== id);
      }
      if (prev.length >= 8) return prev;
      return [...prev, id];
    });
  };

  const handleRunMatrix = () => {
    if (selectedMatrixIds.length < 2) return;
    compute.runControlledBatchMatrix(
      {
        baseConfig: liveConfig,
        category: matrixCategory,
        itemIds: selectedMatrixIds,
        ...(matrixCategory === 'anode' && availableCustomMatrixProfiles.length > 0
          ? { customAnodeProfiles: availableCustomMatrixProfiles }
          : {}),
        ...(matrixCategory === 'cathode' && availableCustomCathodeMatrixProfiles.length > 0
          ? { customCathodeProfiles: availableCustomCathodeMatrixProfiles }
          : {}),
        includeDynamic: matrixIncludeDynamic,
        dynamicHorizonDays: matrixHorizon,
      },
      (res) => setMatrixResult(res)
    );
  };

  const sortedMatrixRows = useMemo(() => {
    if (!matrixResult) return [];
    const copy = [...matrixResult.rows];
    copy.sort((a, b) => {
      switch (matrixSortBy) {
        case 'peakPower':
          return b.peakPowerMWPerM2 - a.peakPowerMWPerM2;
        case 'ce':
          return b.cePercent - a.cePercent;
        case 'ohmic':
          return a.ohmicResistanceOhm - b.ohmicResistanceOhm;
        case 'energy':
          return (b.dynamicEnergyMWh ?? 0) - (a.dynamicEnergyMWh ?? 0);
        case 'fixedPower':
        default:
          return b.fixedLoadPowerMWPerM2 - a.fixedLoadPowerMWPerM2;
      }
    });
    return copy;
  }, [matrixResult, matrixSortBy]);

  const handleRunUncertainty = () => {
    compute.runUncertainty(
      {
        baseConfig: liveConfig,
        sampleCount: Math.max(32, Math.min(160, uncSamples)),
        seed: uncSeed,
        includePolarizationRibbon: uncIncludeRibbon,
      },
      (res) => setUncResult(res)
    );
  };

  const uncLabelContext = useMemo(
    () => ({
      anodeId: liveConfig.anodeMaterialId,
      cathodeId: liveConfig.cathodeMaterialId,
      gdlId: liveConfig.gdlId,
      membraneId: liveConfig.membraneMaterialId,
      microbeName: getMicrobe(liveConfig.microbeId).scientificName,
    }),
    [
      liveConfig.anodeMaterialId,
      liveConfig.cathodeMaterialId,
      liveConfig.gdlId,
      liveConfig.membraneMaterialId,
      liveConfig.microbeId,
    ]
  );

  const progressPct = compute.progress
    ? Math.min(100, Math.round((compute.progress.completed / Math.max(1, compute.progress.total)) * 100))
    : 0;

  return (
    <div className="panel-stack" data-testid="sweeps-compare-workbench">
      {/* Sub-tabs inside Runs & A/B (defaulting to A/B Runs to preserve 100% E2E behavior) */}
      <div className="sweeps-subtabs" role="tablist" aria-label={dict.common.toolsTablistAria}>
        {(
          [
            ['ab-runs', dict.subTabs.abRuns],
            ['sweeps', dict.subTabs.sweeps],
            ['matrix', dict.subTabs.matrix],
            ['uncertainty', dict.subTabs.uncertainty],
            ['sync-dual', dict.subTabs.syncDual],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            data-testid={`sweeps-subtab-${id}`}
            aria-selected={subTab === id}
            className={subTab === id ? 'active' : ''}
            onClick={() => setSubTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Live Compute Worker progress bar (shown whenever background compute job is active) */}
      {compute.busy && compute.progress && (
        <div className="sweeps-progress-box" role="status" data-testid="compute-worker-progress">
          <div className="row-between">
            <span>
              {dict.common.progressLabel}: <strong>{compute.progress.completed}</strong> /{' '}
              {compute.progress.total} ({progressPct}%)
            </span>
            <button type="button" className="btn-small" onClick={() => compute.cancelJob()}>
              {dict.common.cancel}
            </button>
          </div>
          <div className="sweeps-progress-bar">
            <div className="sweeps-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
        </div>
      )}

      {compute.error && (
        <div className="inline-warn" role="alert">
          {compute.error}
        </div>
      )}

      {/* Sub-tab 1: Classic Saved Runs & A/B Compare (100% intact) */}
      {subTab === 'ab-runs' && (
        <RunsCompareTab
          runs={runs}
          slotAId={slotAId}
          slotBId={slotBId}
          onSaveCurrent={onSaveCurrent}
          saveDisabled={saveDisabled ?? isLiveUpdating}
          onQuickPairCompare={onQuickPairCompare}
          onAssignA={onAssignA}
          onAssignB={onAssignB}
          onLoadRun={onLoadRun}
          onDeleteRun={onDeleteRun}
          t={t}
          locale={locale}
        />
      )}

      {/* Sub-tab 2: 1D Parametric Sweeps & 2D Interaction Heatmaps */}
      {subTab === 'sweeps' && (
        <>
          <section className="card" data-testid="sweep-1d-section">
            <div className="row-between">
              <h3>{dict.sweep1d.title}</h3>
              <span className="pill">{liveConfig.fidelity}</span>
            </div>
            <p className="catalog-note">{dict.sweep1d.subtitle}</p>

            <div className="sweeps-form-grid">
              <label className="sweeps-field">
                <span>{dict.sweep1d.parameterLabel}</span>
                <select
                  value={param1D}
                  onChange={(e) => handleParam1DChange(e.target.value as SweepAxisId)}
                  data-testid="sweep-1d-param-select"
                >
                  {ALL_SWEEP_PARAMETER_LIST.map((sp) => {
                    const axisUnit = resolveSweepParameterDomain(liveConfig, sp.id).displayUnit;
                    return (
                      <option key={sp.id} value={sp.id}>
                        {dict.params[sp.id]} ({axisUnit})
                      </option>
                    );
                  })}
                </select>
              </label>

              <label className="sweeps-field">
                <span>{dict.common.modeLabel}</span>
                <select value={mode1D} onChange={(e) => setMode1D(e.target.value as SweepMode)}>
                  <option value="reference">{dict.common.referenceMode}</option>
                  <option value="dynamic">{dict.common.dynamicMode}</option>
                </select>
              </label>
            </div>

            <div className="sweeps-form-grid-3">
              <label className="sweeps-field">
                <span>
                  {dict.sweep1d.minLabel} ({domain1D.displayUnit})
                </span>
                <input
                  type="number"
                  step="any"
                  data-testid="sweep-1d-min-input"
                  value={min1DText}
                  onChange={(e) => setMin1DText(e.target.value)}
                />
              </label>
              <label className="sweeps-field">
                <span>
                  {dict.sweep1d.maxLabel} ({domain1D.displayUnit})
                </span>
                <input
                  type="number"
                  step="any"
                  data-testid="sweep-1d-max-input"
                  value={max1DText}
                  onChange={(e) => setMax1DText(e.target.value)}
                />
              </label>
              <label className="sweeps-field">
                <span>{dict.sweep1d.stepsLabel}</span>
                <input
                  type="number"
                  min={2}
                  max={41}
                  value={steps1D}
                  onChange={(e) => setSteps1D(Math.max(2, Math.min(41, Number(e.target.value) || 2)))}
                />
              </label>
            </div>
            {sweep1DBoundsCheck.error && (
              <div className="inline-warn" role="alert" style={{ marginTop: 6 }} data-testid="sweep-1d-bounds-error">
                {sweep1DBoundsCheck.error}
              </div>
            )}

            <div className="sweeps-form-grid">
              <label className="sweeps-field">
                <span>{dict.sweep1d.spacingLabel}</span>
                <select value={spacing1D} onChange={(e) => setSpacing1D(e.target.value as 'linear' | 'log')}>
                  <option value="linear">{dict.common.linearSpacing}</option>
                  <option value="log">{dict.common.logSpacing}</option>
                </select>
              </label>
              {mode1D === 'dynamic' && (
                <label className="sweeps-field">
                  <span>{dict.common.horizonDays} / {dict.common.inoculum}</span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <select
                      value={horizon1D}
                      onChange={(e) => setHorizon1D(Number(e.target.value) as SweepDynamicHorizonDays)}
                    >
                      <option value={7}>7 {t.experiment.daysUnit}</option>
                      <option value={14}>14 {t.experiment.daysUnit}</option>
                      <option value={30}>30 {t.experiment.daysUnit}</option>
                    </select>
                    <select
                      value={inoculum1D}
                      onChange={(e) => setInoculum1D(e.target.value as InoculumConditionId)}
                    >
                      <option value="fresh">{t.experiment.inoculum.fresh}</option>
                      <option value="partial">{t.experiment.inoculum.partial}</option>
                      <option value="mature">{t.experiment.inoculum.mature}</option>
                    </select>
                  </div>
                </label>
              )}
            </div>

            <label className="sweeps-checkbox">
              <input
                type="checkbox"
                checked={includePeak1D}
                onChange={(e) => setIncludePeak1D(e.target.checked)}
              />
              <span>{dict.sweep1d.includePeakLabel}</span>
            </label>

            <div className="sweeps-action-bar">
              <button
                type="button"
                className="btn-primary"
                disabled={compute.busy || !sweep1DBoundsCheck.valid}
                onClick={handleRunSweep1D}
                data-testid="run-sweep-1d-btn"
              >
                {compute.busy ? dict.common.running : dict.common.run}
              </button>
            </div>

            {sweep1DResult && (
              <>
                <Sweep1DChart result={sweep1DResult} dict={dict} locale={locale} t={t} svgRef={svg1DRef} />
                <div className="sweeps-export-strip">
                  <span className="muted" style={{ fontSize: '0.7rem' }}>
                    {dict.common.elapsedPrefix} {sweep1DResult.elapsedMs} ms
                  </span>
                  <div className="sweeps-export-btns">
                    <button
                      type="button"
                      className="btn-small"
                      onClick={() =>
                        exportPublicationSvg(
                          svg1DRef.current,
                          `mfc-lab-sweep1d-${sweep1DResult.parameterId}.svg`,
                          {
                            title: `${dict.sweep1d.title}: ${dict.params[sweep1DResult.parameterId]}`,
                            subtitle: `${sweep1DResult.topology} · ${sweep1DResult.fidelity} · ${sweep1DResult.mode} (${sweep1DResult.points.length} pts)`,
                            provenanceFooter:
                              locale === 'pl'
                                ? `MFC Lab · Normalizacja do rzutowanej powierzchni anody A_a · ${new Date().toISOString().slice(0, 10)}`
                                : `MFC Lab · Normalized to projected anode area A_a · ${new Date().toISOString().slice(0, 10)}`,
                          }
                        )
                      }
                    >
                      {dict.common.exportSvg}
                    </button>
                    <button
                      type="button"
                      className="btn-small"
                      onClick={() =>
                        triggerFileDownload(
                          `mfc-lab-sweep1d-${sweep1DResult.parameterId}.csv`,
                          formatSweep1DCsv(sweep1DResult),
                          'text/csv'
                        )
                      }
                    >
                      {dict.common.exportCsv}
                    </button>
                    <button
                      type="button"
                      className="btn-small"
                      onClick={() =>
                        exportProvenanceJson(
                          `mfc-lab-sweep1d-${sweep1DResult.parameterId}.json`,
                          sweep1DResult
                        )
                      }
                    >
                      {dict.common.exportJson}
                    </button>
                  </div>
                </div>
              </>
            )}
          </section>

          <section className="card" data-testid="sweep-2d-section">
            <h3>{dict.sweep2d.title}</h3>
            <p className="catalog-note">{dict.sweep2d.subtitle}</p>

            <div className="sweeps-preset-chips" role="group" aria-label={dict.sweep2d.presetsLabel}>
              {SWEEP_2D_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`sweeps-preset-chip ${activePreset2D === preset.id ? 'active' : ''}`}
                  onClick={() => handleApply2DPreset(preset.id)}
                >
                  {dict.presets2D[preset.id]}
                </button>
              ))}
            </div>

            {activePreset2D === 'spacing_x_anode_thickness' && liveConfig.fidelity !== 'L2' && (
              <div className="inline-info" style={{ marginTop: 6 }}>
                {dict.sweep2d.l2RecommendedNote}
              </div>
            )}

            <div className="sweeps-form-grid">
              <label className="sweeps-field">
                <span>{dict.sweep2d.xAxisLabel}</span>
                <select value={xParam2D} onChange={(e) => setXParam2D(e.target.value as SweepAxisId)}>
                  {ALL_SWEEP_PARAMETER_LIST.map((sp) => (
                    <option key={sp.id} value={sp.id}>
                      {dict.params[sp.id]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="sweeps-field">
                <span>{dict.sweep2d.yAxisLabel}</span>
                <select value={yParam2D} onChange={(e) => setYParam2D(e.target.value as SweepAxisId)}>
                  {ALL_SWEEP_PARAMETER_LIST.map((sp) => (
                    <option key={sp.id} value={sp.id}>
                      {dict.params[sp.id]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="sweeps-form-grid-3">
              <label className="sweeps-field">
                <span>{dict.sweep2d.metricLabel}</span>
                <select value={metric2D} onChange={(e) => setMetric2D(e.target.value as Sweep2DMetricId)}>
                  {(
                    [
                      'powerDensityMWPerM2',
                      'peakPowerMWPerM2',
                      'voltageV',
                      'cePercent',
                      'ohmicLossMv',
                    ] as const
                  ).map((m) => (
                    <option key={m} value={m}>
                      {dict.metrics2D[m]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="sweeps-field">
                <span>{dict.sweep2d.gridSizeLabel}</span>
                <input
                  type="number"
                  min={2}
                  max={15}
                  value={gridSize2D}
                  onChange={(e) => setGridSize2D(Math.max(2, Math.min(15, Number(e.target.value) || 5)))}
                />
              </label>
              <label className="sweeps-field">
                <span>{dict.sweep2d.colormapLabel}</span>
                <select value={palette2D} onChange={(e) => setPalette2D(e.target.value as HeatmapPalette)}>
                  <option value="viridis">Viridis</option>
                  <option value="magma">Magma</option>
                </select>
              </label>
            </div>

            {sweep2DUnavailableError && (
              <div className="inline-warn" role="alert" style={{ marginTop: 6 }} data-testid="sweep-2d-bounds-error">
                {sweep2DUnavailableError}
              </div>
            )}

            <div className="sweeps-action-bar">
              <button
                type="button"
                className="btn-primary"
                disabled={compute.busy || Boolean(sweep2DUnavailableError)}
                onClick={handleRunSweep2D}
                data-testid="run-sweep-2d-btn"
              >
                {compute.busy ? dict.common.running : dict.common.run}
              </button>
            </div>

            {sweep2DResult && (
              <>
                <Sweep2DHeatmap
                  result={sweep2DResult}
                  palette={palette2D}
                  dict={dict}
                  locale={locale}
                  t={t}
                  svgRef={svg2DRef}
                />
                <div className="sweeps-export-strip">
                  <span className="muted" style={{ fontSize: '0.7rem' }}>
                    {sweep2DResult.xValues.length}×{sweep2DResult.yValues.length} · {dict.common.elapsedPrefix}{' '}
                    {sweep2DResult.elapsedMs} ms
                  </span>
                  <div className="sweeps-export-btns">
                    <button
                      type="button"
                      className="btn-small"
                      onClick={() =>
                        exportPublicationSvg(
                          svg2DRef.current,
                          `mfc-lab-heatmap-${sweep2DResult.xParam}-x-${sweep2DResult.yParam}.svg`,
                          {
                            title: `${dict.params[sweep2DResult.xParam]} × ${dict.params[sweep2DResult.yParam]}`,
                            subtitle: `${dict.metrics2D[sweep2DResult.metric]} · ${sweep2DResult.topology} (${sweep2DResult.fidelity})`,
                            provenanceFooter:
                              locale === 'pl'
                                ? `MFC Lab · Przemiatanie 2D · Paleta: ${palette2D}`
                                : `MFC Lab 2D Sweep · Palette: ${palette2D}`,
                          }
                        )
                      }
                    >
                      {dict.common.exportSvg}
                    </button>
                    <button
                      type="button"
                      className="btn-small"
                      onClick={() =>
                        triggerFileDownload(
                          `mfc-lab-heatmap-${sweep2DResult.xParam}-x-${sweep2DResult.yParam}.csv`,
                          formatSweep2DCsv(sweep2DResult),
                          'text/csv'
                        )
                      }
                    >
                      {dict.common.exportCsv}
                    </button>
                    <button
                      type="button"
                      className="btn-small"
                      onClick={() =>
                        exportProvenanceJson(
                          `mfc-lab-heatmap-${sweep2DResult.xParam}-x-${sweep2DResult.yParam}.json`,
                          sweep2DResult
                        )
                      }
                    >
                      {dict.common.exportJson}
                    </button>
                  </div>
                </div>
              </>
            )}
          </section>
        </>
      )}

      {/* Sub-tab 3: Controlled Batch Material / Catalyst / Microbe / Substrate Matrix */}
      {subTab === 'matrix' && (
        <section className="card" data-testid="controlled-matrix-section">
          <div className="row-between">
            <h3>{dict.matrix.title}</h3>
            <span className="pill">{dict.matrix.zeroHiddenDiffBadge}</span>
          </div>
          <p className="catalog-note">{dict.matrix.subtitle}</p>

          <div className="sweeps-form-grid">
            <label className="sweeps-field">
              <span>{dict.matrix.categoryLabel}</span>
              <select
                value={matrixCategory}
                onChange={(e) => handleMatrixCategoryChange(e.target.value as BatchMatrixCategory)}
                data-testid="matrix-category-select"
              >
                {(['anode', 'cathode', 'microbe', 'substrate'] as const).map((cat) => (
                  <option key={cat} value={cat}>
                    {dict.matrix.categories[cat]}
                  </option>
                ))}
              </select>
            </label>

            <label className="sweeps-field">
              <span>{dict.matrix.sortByLabel}</span>
              <select value={matrixSortBy} onChange={(e) => setMatrixSortBy(e.target.value as MatrixSortKey)}>
                <option value="fixedPower">{dict.matrix.sortFixedPower}</option>
                <option value="peakPower">{dict.matrix.sortPeakPower}</option>
                <option value="ce">{dict.matrix.sortCe}</option>
                <option value="ohmic">{dict.matrix.sortOhmic}</option>
                {matrixIncludeDynamic && <option value="energy">{dict.matrix.sortEnergy}</option>}
              </select>
            </label>
          </div>

          <div style={{ marginTop: 8 }}>
            <div className="row-between" style={{ fontSize: '0.73rem' }}>
              <strong>
                {dict.matrix.candidatesLabel} ({selectedMatrixIds.length}/8)
              </strong>
              <span className="muted">{dict.matrix.selectRangeHint}</span>
            </div>
            <div className="sweeps-candidate-grid">
              {matrixCatalogOptions.map((opt) => {
                const checked = selectedMatrixIds.includes(opt.id);
                return (
                  <label key={opt.id} className="sweeps-candidate-item">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!checked && selectedMatrixIds.length >= 8}
                      onChange={() => toggleMatrixCandidate(opt.id)}
                    />
                    <span>{matrixItemName(matrixCategory, opt.id, opt.name)}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="sweeps-action-bar" style={{ justifyContent: 'space-between' }}>
            <label className="sweeps-checkbox" style={{ marginTop: 0 }}>
              <input
                type="checkbox"
                checked={matrixIncludeDynamic}
                onChange={(e) => setMatrixIncludeDynamic(e.target.checked)}
              />
              <span>{dict.matrix.includeDynamicLabel}</span>
            </label>
            {matrixIncludeDynamic && (
              <select
                value={matrixHorizon}
                onChange={(e) => setMatrixHorizon(Number(e.target.value) as SweepDynamicHorizonDays)}
                style={{ fontSize: '0.75rem', padding: '3px 6px' }}
              >
                <option value={7}>7 {t.experiment.daysUnit}</option>
                <option value={14}>14 {t.experiment.daysUnit}</option>
                <option value={30}>30 {t.experiment.daysUnit}</option>
              </select>
            )}
          </div>

          <div className="sweeps-action-bar">
            <button
              type="button"
              className="btn-primary"
              disabled={compute.busy || selectedMatrixIds.length < 2}
              onClick={handleRunMatrix}
              data-testid="run-matrix-btn"
            >
              {compute.busy ? dict.common.running : dict.common.run}
            </button>
          </div>

          {matrixResult && (
            <>
              <div className="inline-info" style={{ marginTop: 8 }}>
                <strong>{dict.matrix.heldConstantTitle}:</strong>{' '}
                {matrixResult.category === 'cathode'
                  ? dict.matrix.controlledNoticeCathode
                  : dict.matrix.controlledNoticeGeneral}
                {matrixResult.strippedOverrides && matrixResult.strippedOverrides.length > 0 && (
                  <div style={{ marginTop: 4 }} data-testid="matrix-stripped-overrides">
                    {dict.matrix.strippedOverridesNotice}{' '}
                    <code>{matrixResult.strippedOverrides.join(', ')}</code>
                  </div>
                )}
              </div>

              <ControlledMatrixChart
                rows={sortedMatrixRows}
                sortBy={matrixSortBy}
                dict={dict}
                locale={locale}
                getRowName={(row) => matrixItemName(matrixResult.category, row.id, row.name)}
                svgRef={svgMatrixRef}
              />

              <div className="sweeps-table-scroll">
                <table className="sweeps-data-table" data-testid="controlled-matrix-table">
                  <thead>
                    <tr>
                      <th>{dict.matrix.candidateCol}</th>
                      <th>{dict.matrix.fixedPowerCol}</th>
                      <th>{dict.matrix.peakPowerCol}</th>
                      <th>{dict.matrix.rOptCol}</th>
                      <th>{dict.matrix.voltageCol}</th>
                      <th>{dict.matrix.ceCol}</th>
                      <th>{dict.matrix.ohmicCol}</th>
                      <th>{dict.matrix.limitCol}</th>
                      {matrixResult.includeDynamic && (
                        <>
                          <th>{dict.matrix.energyCol}</th>
                          <th>{dict.matrix.codRemovalCol}</th>
                          <th>{dict.matrix.stabCol}</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {sortedMatrixRows.map((row) => {
                      const localizedDisclosure = localizeMatrixBaselineDisclosure(
                        row.baselineDisclosure,
                        locale,
                        t,
                        {
                          category: matrixResult.category,
                          anodeThicknessMm: row.evaluatedConfig.anodeThicknessM * 1000,
                          anodeAreaCm2: matrixResult.heldConstant.anodeAreaM2 * 1e4,
                          surfaceTreatmentId: matrixResult.heldConstant.surfaceTreatmentId,
                          gdlId: matrixResult.heldConstant.gdlId,
                          substrateType: liveConfig.substrateType,
                        }
                      );
                      const stabLabel =
                        row.stabilizationStatus &&
                        row.stabilizationStatus in t.experiment.stabilization
                          ? t.experiment.stabilization[
                              row.stabilizationStatus as keyof typeof t.experiment.stabilization
                            ]
                          : (row.stabilizationStatus ?? '—');
                      return (
                        <tr key={row.id}>
                          <td title={localizedDisclosure}>
                            <strong>{matrixItemName(matrixResult.category, row.id, row.name)}</strong>
                          </td>
                          <td>{formatFixedLocale(row.fixedLoadPowerMWPerM2, 1, locale)}</td>
                          <td>{formatFixedLocale(row.peakPowerMWPerM2, 1, locale)}</td>
                          <td>
                            {row.optimalResistanceOhm !== null
                              ? `${formatFixedLocale(row.optimalResistanceOhm, 0, locale)} ${t.units.ohms}`
                              : '—'}
                          </td>
                          <td>{formatFixedLocale(row.voltageV * 1000, 0, locale)}</td>
                          <td>{formatFixedLocale(row.cePercent, 1, locale)}%</td>
                          <td>
                            {formatFixedLocale(row.ohmicResistanceOhm, 1, locale)} {t.units.ohms}
                          </td>
                          <td>{dict.limitingRegimes[row.limitingMechanism]}</td>
                          {matrixResult.includeDynamic && (
                            <>
                              <td>
                                {row.dynamicEnergyMWh !== null
                                  ? formatFixedLocale(row.dynamicEnergyMWh, 2, locale)
                                  : '—'}
                              </td>
                              <td>
                                {row.dynamicCodRemovalPct !== null
                                  ? `${formatFixedLocale(row.dynamicCodRemovalPct, 1, locale)}%`
                                  : '—'}
                              </td>
                              <td>
                                {row.stabilizationTimeDays !== null
                                  ? `${formatFixedLocale(row.stabilizationTimeDays, 1, locale)} ${t.experiment.daysUnit}`
                                  : stabLabel}
                              </td>
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="sweeps-export-strip">
                <span className="muted" style={{ fontSize: '0.7rem' }}>
                  {matrixResult.rows.length} {dict.matrix.candidatesCountSuffix} ·{' '}
                  {dict.common.elapsedPrefix} {matrixResult.elapsedMs} ms
                </span>
                <div className="sweeps-export-btns">
                  <button
                    type="button"
                    className="btn-small"
                    onClick={() =>
                      exportPublicationSvg(
                        svgMatrixRef.current,
                        `mfc-lab-matrix-${matrixResult.category}.svg`,
                        {
                          title: `${dict.matrix.title}: ${dict.matrix.categories[matrixResult.category]}`,
                          subtitle: `${matrixResult.heldConstant.topology} · ${matrixResult.heldConstant.fidelity} · R_ext=${matrixResult.heldConstant.externalResistanceOhm} Ω`,
                          provenanceFooter:
                            locale === 'pl'
                              ? matrixResult.category === 'cathode'
                                ? dict.matrix.controlledNoticeCathode
                                : dict.matrix.controlledNoticeGeneral
                              : matrixResult.controlledConditionsNotice,
                        }
                      )
                    }
                  >
                    {dict.common.exportSvg}
                  </button>
                  <button
                    type="button"
                    className="btn-small"
                    onClick={() =>
                      triggerFileDownload(
                        `mfc-lab-matrix-${matrixResult.category}.csv`,
                        formatControlledMatrixCsv(matrixResult),
                        'text/csv'
                      )
                    }
                  >
                    {dict.common.exportCsv}
                  </button>
                  <button
                    type="button"
                    className="btn-small"
                    onClick={() =>
                      exportProvenanceJson(`mfc-lab-matrix-${matrixResult.category}.json`, matrixResult)
                    }
                  >
                    {dict.common.exportJson}
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {/* Sub-tab 4: Sourced-Range Uncertainty & Spearman Sensitivity */}
      {subTab === 'uncertainty' && (
        <section className="card" data-testid="uncertainty-section">
          <div className="row-between">
            <h3>{dict.uncertainty.title}</h3>
            <span className="pill">LHS · {liveConfig.fidelity}</span>
          </div>
          <p className="catalog-note">{dict.uncertainty.subtitle}</p>

          {liveConfig.fidelity === 'L0' ? (
            <div className="inline-warn">{dict.uncertainty.l0UnavailableNote}</div>
          ) : (
            <>
              <div className="sweeps-form-grid">
                <label className="sweeps-field">
                  <span>{dict.uncertainty.samplesLabel}</span>
                  <input
                    type="number"
                    min={32}
                    max={160}
                    step={8}
                    value={uncSamples}
                    onChange={(e) => setUncSamples(Math.max(32, Math.min(160, Number(e.target.value) || 64)))}
                  />
                </label>
                <label className="sweeps-field">
                  <span>{dict.uncertainty.seedLabel}</span>
                  <input
                    type="number"
                    value={uncSeed}
                    onChange={(e) => setUncSeed(Math.round(Number(e.target.value) || 42))}
                  />
                </label>
              </div>

              <label className="sweeps-checkbox">
                <input
                  type="checkbox"
                  checked={uncIncludeRibbon}
                  onChange={(e) => setUncIncludeRibbon(e.target.checked)}
                />
                <span>{dict.uncertainty.includeRibbonLabel}</span>
              </label>

              <div className="sweeps-action-bar">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={compute.busy}
                  onClick={handleRunUncertainty}
                  data-testid="run-uncertainty-btn"
                >
                  {compute.busy ? dict.common.running : dict.common.run}
                </button>
              </div>

              {uncResult && (
                <>
                  {/* Mandatory Honest Scientific Disclosure */}
                  <div className="sweeps-disclosure-banner" role="note" data-testid="uncertainty-disclosure">
                    <strong>{locale === 'pl' ? uncResult.disclosurePl : uncResult.disclosureEn}</strong>
                  </div>

                  {!uncResult.ok ? (
                    <div className="inline-warn" style={{ marginTop: 8 }}>
                      {dict.uncertainty.noRangesNote}
                    </div>
                  ) : (
                    <>
                      {/* KPI p10 / p50 / p90 Cards */}
                      <div className="sweeps-kpi-grid" data-testid="uncertainty-kpi-grid">
                        <div className="sweeps-kpi-card">
                          <span>{dict.uncertainty.kpiPowerLabel}</span>
                          <strong>
                            {formatFixedLocale(uncResult.kpis.powerDensityMWPerM2.p50, 1, locale)}{' '}
                            {t.units.milliwattsPerM2}
                          </strong>
                          <small>
                            p10–p90:{' '}
                            {formatFixedLocale(uncResult.kpis.powerDensityMWPerM2.p10, 1, locale)} –{' '}
                            {formatFixedLocale(uncResult.kpis.powerDensityMWPerM2.p90, 1, locale)} (
                            {dict.uncertainty.baselineShort}{' '}
                            {formatFixedLocale(uncResult.kpis.powerDensityMWPerM2.baseline, 1, locale)}
                            )
                          </small>
                        </div>
                        <div className="sweeps-kpi-card">
                          <span>{dict.uncertainty.kpiVoltageLabel}</span>
                          <strong>
                            {formatFixedLocale(uncResult.kpis.voltageMv.p50, 0, locale)}{' '}
                            {t.units.millivolts}
                          </strong>
                          <small>
                            p10–p90: {formatFixedLocale(uncResult.kpis.voltageMv.p10, 0, locale)} –{' '}
                            {formatFixedLocale(uncResult.kpis.voltageMv.p90, 0, locale)}{' '}
                            {t.units.millivolts}
                          </small>
                        </div>
                        <div className="sweeps-kpi-card">
                          <span>{dict.uncertainty.kpiCeLabel}</span>
                          <strong>{formatFixedLocale(uncResult.kpis.cePercent.p50, 1, locale)}%</strong>
                          <small>
                            p10–p90: {formatFixedLocale(uncResult.kpis.cePercent.p10, 1, locale)}% –{' '}
                            {formatFixedLocale(uncResult.kpis.cePercent.p90, 1, locale)}%
                          </small>
                        </div>
                        <div className="sweeps-kpi-card">
                          <span>{dict.uncertainty.kpiOhmicLabel}</span>
                          <strong>
                            {formatFixedLocale(uncResult.kpis.ohmicResistanceOhm.p50, 1, locale)}{' '}
                            {t.units.ohms}
                          </strong>
                          <small>
                            p10–p90:{' '}
                            {formatFixedLocale(uncResult.kpis.ohmicResistanceOhm.p10, 1, locale)} –{' '}
                            {formatFixedLocale(uncResult.kpis.ohmicResistanceOhm.p90, 1, locale)}{' '}
                            {t.units.ohms}
                          </small>
                        </div>
                      </div>

                      {/* Polarization Ribbon */}
                      {uncResult.polarizationRibbon.length >= 2 && (
                        <>
                          <h4 style={{ marginTop: 10, marginBottom: 2, fontSize: '0.8rem' }}>
                            {dict.uncertainty.ribbonTitle}
                          </h4>
                          <UncertaintyRibbonChart
                            ribbon={uncResult.polarizationRibbon}
                            dict={dict}
                            locale={locale}
                            svgRef={svgRibbonRef}
                          />
                        </>
                      )}

                      {/* Spearman Rank Tornado */}
                      {uncResult.spearmanSensitivity.length > 0 && (
                        <>
                          <h4 style={{ marginTop: 10, marginBottom: 2, fontSize: '0.8rem' }}>
                            {dict.uncertainty.spearmanTitle}
                          </h4>
                          <p className="catalog-note" style={{ marginTop: 0 }}>
                            {dict.uncertainty.spearmanSubtitle}
                          </p>
                          <SpearmanTornadoChart
                            entries={uncResult.spearmanSensitivity}
                            dict={dict}
                            locale={locale}
                            formatEntryLabel={(entry) =>
                              localizeUncertaintyParamLabel(
                                entry.parameterId,
                                entry.label,
                                locale,
                                t,
                                uncLabelContext
                              )
                            }
                            svgRef={svgSpearmanRef}
                          />
                        </>
                      )}

                      {/* Export buttons */}
                      <div className="sweeps-export-strip">
                        <span className="muted" style={{ fontSize: '0.7rem' }}>
                          N={uncResult.completedSamples} · {dict.uncertainty.seedShort}=
                          {uncResult.seed} · {uncResult.elapsedMs} ms
                        </span>
                        <div className="sweeps-export-btns">
                          {uncResult.polarizationRibbon.length >= 2 && (
                            <button
                              type="button"
                              className="btn-small"
                              onClick={() =>
                                exportPublicationSvg(svgRibbonRef.current, 'mfc-lab-uncertainty-ribbon.svg', {
                                  title: dict.uncertainty.ribbonTitle,
                                  subtitle: `LHS N=${uncResult.completedSamples}, ${dict.uncertainty.seedShort}=${uncResult.seed} · ${uncResult.topology} (${uncResult.fidelity})`,
                                  provenanceFooter:
                                    locale === 'pl'
                                      ? dict.uncertainty.subtitle
                                      : uncResult.disclosureEn,
                                })
                              }
                            >
                              {dict.common.exportSvg}
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-small"
                            onClick={() =>
                              triggerFileDownload(
                                'mfc-lab-uncertainty-sensitivity.csv',
                                formatUncertaintyCsv(uncResult),
                                'text/csv'
                              )
                            }
                          >
                            {dict.common.exportCsv}
                          </button>
                          <button
                            type="button"
                            className="btn-small"
                            onClick={() =>
                              exportProvenanceJson('mfc-lab-uncertainty-provenance.json', uncResult)
                            }
                          >
                            {dict.common.exportJson}
                          </button>
                        </div>
                      </div>

                      {/* Provenance Audit Drawers */}
                      <details className="provenance-drawer" style={{ marginTop: 8 }}>
                        <summary className="provenance-summary">
                          <span className="provenance-summary-title">
                            {dict.uncertainty.sampledAuditTitle} ({uncResult.sampledParameters.length})
                          </span>
                        </summary>
                        <ul className="sweeps-audit-list">
                          {uncResult.sampledParameters.map((p) => (
                            <li key={p.id} className="sweeps-audit-item">
                              <div className="sweeps-audit-head">
                                <span>
                                  {localizeUncertaintyParamLabel(
                                    p.id,
                                    p.label,
                                    locale,
                                    t,
                                    uncLabelContext
                                  )}
                                </span>
                                <span>
                                  [{formatCompactLocaleNumber(p.range[0], locale)} –{' '}
                                  {formatCompactLocaleNumber(p.range[1], locale)}] {p.unit}
                                </span>
                              </div>
                              <div className="sweeps-audit-meta">
                                {t.research.provenanceInspector.statuses[p.status]} · {p.source}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </details>

                      <details className="provenance-drawer" style={{ marginTop: 6 }}>
                        <summary className="provenance-summary">
                          <span className="provenance-summary-title">
                            {dict.uncertainty.excludedAuditTitle} ({uncResult.excludedParameters.length})
                          </span>
                        </summary>
                        <ul className="sweeps-audit-list">
                          {uncResult.excludedParameters.map((p) => (
                            <li key={p.id} className="sweeps-audit-item">
                              <div className="sweeps-audit-head">
                                <span>
                                  {localizeUncertaintyParamLabel(
                                    p.id,
                                    p.label,
                                    locale,
                                    t,
                                    uncLabelContext
                                  )}
                                </span>
                                <span className={`prov-status-badge prov-status-${p.status}`}>
                                  {t.research.provenanceInspector.statuses[p.status]}
                                </span>
                              </div>
                              <div className="sweeps-audit-meta">
                                {dict.uncertainty.exclusionReasons[p.reason]} · {p.source}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </details>
                    </>
                  )}
                </>
              )}
            </>
          )}
        </section>
      )}

      {/* Sub-tab 5: Synchronized Dual Reactor Compare */}
      {subTab === 'sync-dual' && (
        <SyncDualReactorCompare
          liveConfig={liveConfig}
          runs={runs}
          compute={compute}
          t={t}
          locale={locale}
        />
      )}
    </div>
  );
}
