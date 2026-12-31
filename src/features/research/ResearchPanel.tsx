import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { MOBILE_COPY } from '../../app/mobileCopy.ts';
import { CORPUS_RANGES } from '../../data/catalogs/corpusRanges.ts';
import {
  type CustomCathodeLibraryStore,
  type CustomCathodeProfileRevision,
  type CustomMembraneLibraryStore,
  type CustomMembraneProfileRevision,
  getLatestCustomCathodeRevisions,
  getLatestCustomMembraneRevisions,
  isCustomCathodeId,
  loadCustomCathodeLibrary,
  loadCustomMembraneLibrary,
  saveCustomCathodeLibrary,
  saveCustomMembraneLibrary,
} from '../../data/catalogs/customComponents.ts';
import {
  type CustomAnodeLibraryStore,
  type CustomAnodeProfileRevision,
  getLatestCustomAnodeRevisions,
  isCustomAnodeId,
  loadCustomAnodeLibrary,
  saveCustomAnodeLibrary,
} from '../../data/catalogs/customMaterials.ts';
import {
  buildCustomLibraryRecoveryExport,
  createInitialCustomPersistenceState,
  type CustomLibraryKind,
  type CustomLibraryPersistenceState,
  type CustomLibraryPersistResult,
  recordCustomPersistenceOutcome,
  retryCustomLibraryPersist,
} from '../../data/catalogs/customPersistence.ts';
import {
  ANODE_MATERIALS,
  ANODE_SURFACE_TREATMENTS,
  CATHODE_MATERIALS,
  getAnodeSurfaceTreatment,
  getCathodeAssemblyPreset,
  getCathodeAssemblyPresetsForTopology,
  getCathodeMaterial,
  getCathodesForTopology,
  getCathodeTopologySupport,
  getDefaultGdlForTopology,
  getGdl,
  getGdlsForTopology,
  hasGdl,
  resolveAnodeMaterial,
  resolveAnodeThicknessDomain,
  resolveCathodeMaterial,
  resolveMembraneMaterial,
} from '../../data/catalogs/materials.ts';
import { findSharedMaterialByRoleCatalogId } from '../../data/catalogs/sharedMaterials.ts';
import { getMicrobe, MICROBE_CATALOG } from '../../data/catalogs/microbes.ts';
import {
  deriveTafelSlopeMvPerDecade,
  type ExperimentParameterOverride,
} from '../../data/catalogs/provenance.ts';
import {
  formatCompactLocaleNumber,
  formatExponentialLocale,
  formatFixedLocale,
  formatLocaleNumber,
} from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import type { ReactorPartId } from '../../scene/types.ts';
import { Kinetics, UnitConversions } from '../../simulation/constants.ts';
import {
  CATHODE_RESEARCH_OVERRIDE_SPECS,
  type CathodeResearchOverridePath,
  computeCathodeO2Transport,
  computeEffectiveElectrolyteConductivitySPerM,
  computeHalfCellThermodynamics,
  resolveAnodeElectrodeCouple,
  resolveAnodePorousProperties,
  resolveCanonicalOverridePath,
  resolveElectrodeAreas,
  resolveResearchOverrides,
} from '../../simulation/engine.ts';
import {
  type MatchedMaterialCompareResult,
  type ModelFidelity,
  type SavedRun,
  type SimulationConfig,
  type SimulationSnapshot,
  SUBSTRATE_TYPES,
} from '../../simulation/types.ts';
import { serializeSimulationJson } from '../../simulation/serialization.ts';
import type { SimulationController } from '../../worker/useSimulationWorker.ts';
import { PART_EXPLANATIONS } from '../lab/partExplanations.ts';
import {
  buildL2AnodeOverpotentialJsonPayload,
  formatL2AnodeOverpotentialCsv,
} from '../shared/exportUtils.ts';
import { CorpusRangeHint } from './CorpusRangeHint.tsx';
import {
  formatCustomMaterialDisplayName,
  formatCustomRevisionMetadata,
} from './customMaterialDisplay.ts';
import { CUSTOM_MATERIALS_I18N } from './customMaterialsI18n.ts';
import { CustomPersistenceBanner } from './CustomPersistenceBanner.tsx';
import { ExternalLoadControl, formatResistanceLabel } from './ExternalLoadControl.tsx';
import { GeometrySection } from './GeometrySection.tsx';
import type { GeometryHighlightDimension } from './geometryUiHelpers.ts';
import type { MatchedOverlayAxis } from './MatchedMaterialOverlayCard.tsx';
import { ProvenanceDrawer } from './ProvenanceDrawer.tsx';
import {
  type CustomComponentTab,
  QuickCustomMaterialPanel,
} from './QuickCustomMaterialPanel.tsx';
import { downloadBlobSafe } from './researchI18n.ts';
import { SeparatorSelector } from './SeparatorSelector.tsx';
import {
  INITIAL_VALIDATION_SESSION_STATE,
  type ValidationSessionState,
} from './validationSession.ts';
import './research.css';

const LazyCustomMaterialsPanel = lazy(() =>
  import('./CustomMaterialsPanel.tsx').then((m) => ({ default: m.CustomMaterialsPanel }))
);
const LazyResearchAnalyzeTab = lazy(() =>
  import('./ResearchAnalyzeTab.tsx').then((m) => ({ default: m.ResearchAnalyzeTab }))
);
const LazyValidationCalibrationTab = lazy(() =>
  import('./ValidationCalibrationTab.tsx').then((m) => ({ default: m.ValidationCalibrationTab }))
);
const LazySweepsCompareTab = lazy(() =>
  import('./SweepsCompareTab.tsx').then((m) => ({ default: m.SweepsCompareTab }))
);

function formatMaterialLicense(license: string, reference: string): string {
  return /materials project/i.test(reference)
    ? `${license} (Materials Project: Jain et al. 2013)`
    : license;
}

export type ResearchTabId = 'parameters' | 'analyze' | 'validate' | 'runs';

const EET_MECHANISM_TRANSLATION_KEYS: Partial<
  Record<string, keyof TranslationDictionary['parameters']['eetMechanisms']>
> = {
  'Syntrophic fermenters + Geobacteraceae electrogens + aerobic scavengers': 'syntrophicConsortium',
  'Direct outer-membrane cytochromes / nanowires': 'directCytochromesNanowires',
  'Extracellular electron transfer': 'extracellularElectronTransfer',
  'Flavin-based extracellular electron transfer': 'flavinMediated',
  'Phenazine-mediated extracellular electron transfer': 'phenazineMediated',
  'Direct outer-membrane cytochromes / flavin-assisted nanowires':
    'directCytochromesFlavinNanowires',
  'Light-dependent extracellular electron transfer': 'lightDependent',
};

interface ResearchPanelProps {
  sim: SimulationController;
  t: TranslationDictionary;
  locale: Locale;
  activeTab: ResearchTabId;
  onTabChange: (tab: ResearchTabId) => void;
  selectedPart: ReactorPartId | null;
  onClearSelectedPart: () => void;
  onHighlightDimension?: (dim: GeometryHighlightDimension | null) => void;
  onScrollToExperiment: () => void;
  runs: SavedRun[];
  slotAId: string | null;
  slotBId: string | null;
  onSaveCurrentRun: () => void;
  onQuickPairCompare: () => void;
  onAssignA: (id: string) => void;
  onAssignB: (id: string) => void;
  onLoadRun: (run: SavedRun) => void;
  onDeleteRun: (id: string) => void;
}

function formatMicrobeNumber(value: number, locale: Locale): string {
  return new Intl.NumberFormat(locale === 'pl' ? 'pl-PL' : 'en-US', {
    maximumFractionDigits: 2,
  }).format(value);
}

function upsertResearchOverride(
  existing: readonly ExperimentParameterOverride[] | undefined,
  path: CathodeResearchOverridePath,
  value: number
): ExperimentParameterOverride[] {
  const spec = CATHODE_RESEARCH_OVERRIDE_SPECS[path];
  const filtered = (existing ?? []).filter(
    (ov) => resolveCanonicalOverridePath(ov.parameterPath) !== path
  );
  return [
    ...filtered,
    {
      parameterPath: path,
      overrideValue: value,
      unit: spec.unit,
      validRange: spec.validRange,
      status: 'illustrative',
      source: 'Experiment-local Research Mode override',
    },
  ];
}

function removeResearchOverride(
  existing: readonly ExperimentParameterOverride[] | undefined,
  path: CathodeResearchOverridePath
): ExperimentParameterOverride[] | undefined {
  const next = (existing ?? []).filter(
    (ov) => resolveCanonicalOverridePath(ov.parameterPath) !== path
  );
  return next.length > 0 ? next : undefined;
}

export interface L2AnodeOverpotentialCardProps {
  readonly snapshot: SimulationSnapshot;
  readonly config: SimulationConfig;
  readonly t: TranslationDictionary;
  readonly locale: Locale;
}

/**
 * Displays the exact `#57` 4-mechanism Joule-power-weighted decomposition of the L2
 * composite porous-anode overpotential (`anodeTotalOverpotentialV` = BV activation +
 * solid-matrix drop Δφ_s + pore ionic drop Δφ_l + pore concentration loss) with
 * accessible tabular data and reproducible SI CSV/JSON export.
 */
export function L2AnodeOverpotentialCard({
  snapshot,
  config,
  t,
  locale,
}: L2AnodeOverpotentialCardProps) {
  if (config.fidelity !== 'L2' || !snapshot.l2Profile) return null;
  const lb = snapshot.outputs.lossBreakdown;
  const ll = t.research.lossLabels;
  const totalAnodeV = lb.anodeTotalOverpotentialV;
  const denomAnode = Math.max(1e-9, totalAnodeV);
  const denomEmf = Math.max(1e-6, lb.reversibleVoltageV);
  const items = [
    {
      key: 'anodeBvActivationLossV',
      label: ll.anodeBvActivation,
      valueV: lb.anodeBvActivationLossV,
      color: '#f59e0b',
    },
    {
      key: 'anodePorousMatrixOhmicLossV',
      label: ll.anodePorousMatrixOhmic,
      valueV: lb.anodePorousMatrixOhmicLossV,
      color: '#dc2626',
    },
    {
      key: 'anodePorousIonicLossV',
      label: ll.anodePorousIonic,
      valueV: lb.anodePorousIonicLossV,
      color: '#2563eb',
    },
    {
      key: 'anodePoreConcentrationLossV',
      label: ll.anodePoreConcentration,
      valueV: lb.anodePoreConcentrationLossV,
      color: '#7c3aed',
    },
  ] as const;
  const sum4V = items.reduce((acc, item) => acc + item.valueV, 0);
  const closureResidualMv = Math.abs(totalAnodeV - sum4V) * 1000;

  return (
    <section className="card" data-testid="l2-anode-overpotential-card">
      <div className="row-between">
        <h3>{ll.l2AnodeDecompositionTitle}</h3>
        <span className="prov-chip" data-testid="l2-anode-total-overpotential">
          η<sub>an,tot</sub> = {formatFixedLocale(totalAnodeV * 1000, 1, locale)}{' '}
          {t.units.millivolts}
        </span>
      </div>
      <p className="catalog-note" style={{ margin: '2px 0 8px' }}>
        {ll.l2AnodeDecompositionNote}
      </p>

      <div className="loss-breakdown">
        <div
          className="stacked-bar"
          role="group"
          aria-label={ll.l2AnodeDecompositionTitle}
        >
          {items.map((item) => {
            const pct = totalAnodeV > 1e-9 ? Math.max(0, (item.valueV / denomAnode) * 100) : 0;
            if (pct < 0.4) return null;
            return (
              <span
                key={item.key}
                className="stacked-segment"
                style={{ width: `${pct}%`, background: item.color }}
                title={`${item.label}: ${formatFixedLocale(item.valueV * 1000, 2, locale)} ${t.units.millivolts} (${formatFixedLocale(pct, 1, locale)}%)`}
              />
            );
          })}
        </div>

        <div className="loss-grid">
          {items.map((item) => {
            const shareAnodePct =
              totalAnodeV > 1e-9 ? (item.valueV / denomAnode) * 100 : 0;
            return (
              <div
                key={item.key}
                className="loss-row"
                data-testid={`l2-anode-loss-${item.key}`}
              >
                <span className="legend-item">
                  <i className="dot" style={{ background: item.color }} />
                  {item.label}
                </span>
                <strong>
                  {formatFixedLocale(item.valueV * 1000, 2, locale)} {t.units.millivolts} (
                  {formatFixedLocale(shareAnodePct, 1, locale)}%)
                </strong>
              </div>
            );
          })}
        </div>

        <table className="compare-table" style={{ marginTop: 6 }}>
          <thead>
            <tr>
              <th scope="col">{ll.l2AnodeDecompositionTitle}</th>
              <th scope="col">{t.units.millivolts}</th>
              <th scope="col">{ll.l2AnodeShareOfAnodeCol}</th>
              <th scope="col">% E_emf</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.key}>
                <td>{item.label}</td>
                <td>{formatFixedLocale(item.valueV * 1000, 2, locale)}</td>
                <td>
                  {formatFixedLocale(
                    totalAnodeV > 1e-9 ? (item.valueV / denomAnode) * 100 : 0,
                    1,
                    locale
                  )}
                  %
                </td>
                <td>{formatFixedLocale((item.valueV / denomEmf) * 100, 1, locale)}%</td>
              </tr>
            ))}
            <tr>
              <td>
                <strong>{ll.anodeTotalOverpotential}</strong>
              </td>
              <td>
                <strong>{formatFixedLocale(totalAnodeV * 1000, 2, locale)}</strong>
              </td>
              <td>
                <strong>{totalAnodeV > 1e-9 ? formatFixedLocale(100, 1, locale) : formatFixedLocale(0, 1, locale)}%</strong>
              </td>
              <td>
                <strong>{formatFixedLocale((totalAnodeV / denomEmf) * 100, 1, locale)}%</strong>
              </td>
            </tr>
          </tbody>
        </table>

        <div className="row-between" style={{ marginTop: 6, flexWrap: 'wrap', gap: 6 }}>
          <small className="catalog-note" style={{ margin: 0 }}>
            {ll.l2AnodeClosureResidual}: {formatExponentialLocale(closureResidualMv, 1, locale)}{' '}
            {t.units.millivolts}
          </small>
          <div className="custom-mat-io-row">
            <button
              type="button"
              className="btn-small"
              data-testid="export-l2-anode-losses-csv"
              onClick={() =>
                downloadBlobSafe(
                  `mfc-lab-${config.topology}-l2-anode-overpotential.csv`,
                  formatL2AnodeOverpotentialCsv(snapshot, config),
                  'text/csv'
                )
              }
            >
              {ll.l2AnodeExportCsv}
            </button>
            <button
              type="button"
              className="btn-small"
              data-testid="export-l2-anode-losses-json"
              onClick={() =>
                downloadBlobSafe(
                  `mfc-lab-${config.topology}-l2-anode-overpotential.json`,
                  serializeSimulationJson(buildL2AnodeOverpotentialJsonPayload(snapshot, config), 2),
                  'application/json'
                )
              }
            >
              {ll.l2AnodeExportJson}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

export function ResearchPanel({
  sim,
  t,
  locale,
  activeTab,
  onTabChange,
  selectedPart,
  onClearSelectedPart,
  onHighlightDimension,
  onScrollToExperiment,
  runs,
  slotAId,
  slotBId,
  onSaveCurrentRun,
  onQuickPairCompare,
  onAssignA,
  onAssignB,
  onLoadRun,
  onDeleteRun,
}: ResearchPanelProps) {
  const { liveConfig: config, reference, runMatchedMaterialCompare } = sim;
  const { snapshot } = reference;

  const [validationSession, setValidationSession] = useState<ValidationSessionState>(
    INITIAL_VALIDATION_SESSION_STATE
  );
  const [customAnodeLibrary, setCustomAnodeLibrary] = useState<CustomAnodeLibraryStore>(() =>
    loadCustomAnodeLibrary()
  );
  const [customCathodeLibrary, setCustomCathodeLibrary] = useState<CustomCathodeLibraryStore>(() =>
    loadCustomCathodeLibrary()
  );
  const [customMembraneLibrary, setCustomMembraneLibrary] = useState<CustomMembraneLibraryStore>(() =>
    loadCustomMembraneLibrary()
  );
  const [customPersistence, setCustomPersistence] = useState<CustomLibraryPersistenceState>(() =>
    createInitialCustomPersistenceState()
  );
  const [customWorkbenchOpen, setCustomWorkbenchOpen] = useState(false);
  const [quickCustomOpen, setQuickCustomOpen] = useState(false);
  const [quickCustomTab, setQuickCustomTab] = useState<CustomComponentTab>('anode');
  const [openSetupGroups, setOpenSetupGroups] = useState<{
    fidelity: boolean;
    materials: boolean;
    biology: boolean;
    geometry: boolean;
  }>({
    fidelity: true,
    materials: true,
    biology: true,
    geometry: true,
  });
  const toggleSetupGroup = (key: 'fidelity' | 'materials' | 'biology' | 'geometry') => {
    setOpenSetupGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };
  const anySetupGroupOpen =
    openSetupGroups.fidelity ||
    openSetupGroups.materials ||
    openSetupGroups.biology ||
    openSetupGroups.geometry;
  const handleToggleAllSetupGroups = () => {
    const next = !anySetupGroupOpen;
    setOpenSetupGroups({
      fidelity: next,
      materials: next,
      biology: next,
      geometry: next,
    });
  };
  const mc = MOBILE_COPY[locale];
  const quickCustomAnchorRef = useRef<HTMLDivElement | null>(null);
  const openQuickCustomCreator = (tab: CustomComponentTab) => {
    setQuickCustomTab(tab);
    setQuickCustomOpen(true);
    setCustomWorkbenchOpen(false);
    requestAnimationFrame(() => {
      quickCustomAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };
  const [refScale, setRefScale] = useState<'SHE' | 'AgAgCl'>('SHE');
  const [compareAxis, setCompareAxis] = useState<MatchedOverlayAxis>('none');
  const [compareMaterialId, setCompareMaterialId] = useState<string>('plain-carbon');
  const [matchedCompareResult, setMatchedCompareResult] =
    useState<MatchedMaterialCompareResult | null>(null);
  const [matchedCompareError, setMatchedCompareError] = useState<string | null>(null);
  const latestCompareReqRef = useRef(0);
  const [lastFiniteResistanceOhm, setLastFiniteResistanceOhm] = useState<number>(() =>
    Number.isFinite(config.externalResistanceOhm) ? config.externalResistanceOhm : 150
  );

  const isL0 = config.fidelity === 'L0';
  const isL2 = config.fidelity === 'L2';
  const isOpenCircuit = !Number.isFinite(config.externalResistanceOhm);
  const isContinuous = config.flowRateM3PerS > 1e-15;
  const isHCell = config.topology === 'dual-chamber-hcell';

  const handleCompareAxisChange = (nextAxis: MatchedOverlayAxis) => {
    setCompareAxis(nextAxis);
    setMatchedCompareError(null);
    if (nextAxis === 'anode') {
      const defaultAlt =
        ANODE_MATERIALS.find((m) => m.id !== config.anodeMaterialId)?.id ??
        ANODE_MATERIALS[0].id;
      setCompareMaterialId(defaultAlt);
    } else if (nextAxis === 'cathode') {
      const preferred = config.cathodeMaterialId === 'plain-carbon' ? 'pt-c' : 'plain-carbon';
      setCompareMaterialId(preferred);
    }
  };

  const handleCompareMaterialChange = (nextId: string) => {
    setMatchedCompareError(null);
    setCompareMaterialId(nextId);
  };

  const handleUpdateCustomLibrary = (
    nextStore: CustomAnodeLibraryStore
  ): CustomLibraryPersistResult => {
    setCustomAnodeLibrary(nextStore);
    const result = saveCustomAnodeLibrary(nextStore);
    setCustomPersistence((prev) => recordCustomPersistenceOutcome(prev, result, 'save'));
    return result;
  };

  const handleUpdateCustomCathodeLibrary = (
    nextStore: CustomCathodeLibraryStore
  ): CustomLibraryPersistResult => {
    setCustomCathodeLibrary(nextStore);
    const result = saveCustomCathodeLibrary(nextStore);
    setCustomPersistence((prev) => recordCustomPersistenceOutcome(prev, result, 'save'));
    return result;
  };

  const handleUpdateCustomMembraneLibrary = (
    nextStore: CustomMembraneLibraryStore
  ): CustomLibraryPersistResult => {
    setCustomMembraneLibrary(nextStore);
    const result = saveCustomMembraneLibrary(nextStore);
    setCustomPersistence((prev) => recordCustomPersistenceOutcome(prev, result, 'save'));
    return result;
  };

  const handleRetryCustomLibrary = (library: CustomLibraryKind): CustomLibraryPersistResult => {
    const store =
      library === 'anode'
        ? customAnodeLibrary
        : library === 'cathode'
          ? customCathodeLibrary
          : customMembraneLibrary;
    const { result, nextState } = retryCustomLibraryPersist(library, store, customPersistence);
    setCustomPersistence(nextState);
    return result;
  };

  const handleExportCustomRecovery = (library: CustomLibraryKind) => {
    const payload = buildCustomLibraryRecoveryExport(library, {
      anode: customAnodeLibrary,
      cathode: customCathodeLibrary,
      membrane: customMembraneLibrary,
    });
    downloadBlobSafe(payload.filename, payload.content, payload.mimeType);
  };

  const activeCustomRevisions = useMemo(
    () => getLatestCustomAnodeRevisions(customAnodeLibrary, { includeArchived: false }),
    [customAnodeLibrary]
  );
  const activeCustomCathodeRevisions = useMemo(
    () => getLatestCustomCathodeRevisions(customCathodeLibrary, { includeArchived: false }),
    [customCathodeLibrary]
  );
  const activeCustomMembraneRevisions = useMemo(
    () => getLatestCustomMembraneRevisions(customMembraneLibrary, { includeArchived: false }),
    [customMembraneLibrary]
  );

  useEffect(() => {
    if (activeTab !== 'analyze' || compareAxis === 'none' || isL0) {
      latestCompareReqRef.current += 1;
      return;
    }
    let cancelled = false;
    const compareCustomAnodeProfile =
      compareAxis === 'anode' && isCustomAnodeId(compareMaterialId)
        ? (activeCustomRevisions.find((r) => r.profileId === compareMaterialId) ??
          (config.customAnodeProfile?.profileId === compareMaterialId
            ? config.customAnodeProfile
            : null))
        : undefined;
    const compareCustomCathodeProfile =
      compareAxis === 'cathode' && isCustomCathodeId(compareMaterialId)
        ? (activeCustomCathodeRevisions.find((r) => r.profileId === compareMaterialId) ??
          (config.customCathodeProfile?.profileId === compareMaterialId
            ? config.customCathodeProfile
            : null))
        : undefined;
    const reqId = runMatchedMaterialCompare(
      {
        kind: compareAxis,
        compareMaterialId,
        ...(compareCustomAnodeProfile !== undefined ? { compareCustomAnodeProfile } : {}),
        ...(compareCustomCathodeProfile !== undefined ? { compareCustomCathodeProfile } : {}),
      },
      (res) => {
        if (!cancelled && reqId === latestCompareReqRef.current) {
          setMatchedCompareError(null);
          setMatchedCompareResult(res);
        }
      },
      (errMsg) => {
        if (!cancelled && reqId === latestCompareReqRef.current) {
          setMatchedCompareError(errMsg);
        }
      }
    );
    latestCompareReqRef.current = reqId;
    return () => {
      cancelled = true;
      latestCompareReqRef.current += 1;
    };
  }, [
    activeTab,
    compareAxis,
    compareMaterialId,
    isL0,
    reference.generation,
    runMatchedMaterialCompare,
    activeCustomRevisions,
    activeCustomCathodeRevisions,
    config.customAnodeProfile,
    config.customCathodeProfile,
  ]);

  const activeMatchedCompare =
    compareAxis !== 'none' &&
    !isL0 &&
    matchedCompareResult !== null &&
    matchedCompareResult.kind === compareAxis &&
    matchedCompareResult.sideB.materialId === compareMaterialId
      ? matchedCompareResult
      : null;
  const matchedCompareLoading =
    activeTab === 'analyze' &&
    compareAxis !== 'none' &&
    !isL0 &&
    matchedCompareError === null &&
    (activeMatchedCompare === null || activeMatchedCompare.baseGeneration !== reference.generation);

  const customMaterialsDict = CUSTOM_MATERIALS_I18N[locale];

  const effectiveConductivity = useMemo(
    () => computeEffectiveElectrolyteConductivitySPerM(config),
    [config]
  );
  const o2Transport = useMemo(() => computeCathodeO2Transport(config), [config]);
  const electrodeCouple = useMemo(() => resolveAnodeElectrodeCouple(config).couple, [config]);
  const hcellDeltaPh = isHCell ? config.catholytePh - config.ph : 0;
  // Route all pH-EMF thermodynamics through the single canonical solver function (memoized, #6 P2).
  const { hcellNernstShiftMv, uniformPhEmfSlopeMvPerPh } = useMemo(() => {
    const hShift = isHCell
      ? (computeHalfCellThermodynamics({
          temperatureK: config.temperatureK,
          anolytePh: config.ph,
          catholytePh: config.catholytePh,
          codKgPerM3: config.initialCodKgPerM3,
          pO2Pa: o2Transport.pO2Pa,
          substrateType: electrodeCouple,
        }).thermodynamicEmfV -
          computeHalfCellThermodynamics({
            temperatureK: config.temperatureK,
            anolytePh: config.ph,
            catholytePh: config.ph,
            codKgPerM3: config.initialCodKgPerM3,
            pO2Pa: o2Transport.pO2Pa,
            substrateType: electrodeCouple,
          }).thermodynamicEmfV) *
        1000
      : 0;
    const slope =
      (computeHalfCellThermodynamics({
        temperatureK: config.temperatureK,
        anolytePh: config.ph + 0.5,
        catholytePh: config.ph + 0.5,
        codKgPerM3: config.initialCodKgPerM3,
        pO2Pa: o2Transport.pO2Pa,
        substrateType: electrodeCouple,
      }).thermodynamicEmfV -
        computeHalfCellThermodynamics({
          temperatureK: config.temperatureK,
          anolytePh: config.ph - 0.5,
          catholytePh: config.ph - 0.5,
          codKgPerM3: config.initialCodKgPerM3,
          pO2Pa: o2Transport.pO2Pa,
          substrateType: electrodeCouple,
        }).thermodynamicEmfV) *
      1000;
    return { hcellNernstShiftMv: hShift, uniformPhEmfSlopeMvPerPh: slope };
  }, [
    isHCell,
    config.temperatureK,
    config.ph,
    config.catholytePh,
    config.initialCodKgPerM3,
    o2Transport.pO2Pa,
    electrodeCouple,
  ]);

  const tempC = UnitConversions.kelvinToCelsius(config.temperatureK);
  const roundedKelvin = Math.round(config.temperatureK * 10) / 10;
  const codMgL = UnitConversions.kgPerM3ToMgPerL(config.initialCodKgPerM3);
  const influentCodMgL = UnitConversions.kgPerM3ToMgPerL(config.influentCodKgPerM3);
  const { anodeAreaM2, cathodeAreaM2 } = resolveElectrodeAreas(config);

  const resolvedAnode = useMemo(() => resolveAnodeMaterial(config), [config]);
  const anodeMat = resolvedAnode.record;
  const cathodeMat = useMemo(() => resolveCathodeMaterial(config), [config]);
  const membraneMat = useMemo(() => resolveMembraneMaterial(config), [config]);
  const membraneLabel = locale === 'pl' ? membraneMat.namePl : membraneMat.name;
  const isCustomCathodeActive =
    isCustomCathodeId(config.cathodeMaterialId) && Boolean(config.customCathodeProfile);
  const anodeDisplay = t.research.materialLabels.anodes[anodeMat.id] ?? {
    name: anodeMat.name,
    description: anodeMat.notes,
    warnings: anodeMat.warnings,
  };
  const cathodeDisplay = t.research.materialLabels.cathodes[cathodeMat.id] ?? {
    name: cathodeMat.name,
    description: cathodeMat.notes,
    warnings: cathodeMat.warnings,
    formulationName: cathodeMat.formulationName,
    supportMaterial: cathodeMat.supportMaterial,
    preparationMethod: cathodeMat.preparationMethod,
  };
  const treatment = getAnodeSurfaceTreatment(config.surfaceTreatmentId);
  const microbe = getMicrobe(config.microbeId);
  const eetMechanismKey = EET_MECHANISM_TRANSLATION_KEYS[microbe.eetMechanism];
  const eetMechanismLabel = eetMechanismKey
    ? t.parameters.eetMechanisms[eetMechanismKey]
    : microbe.eetMechanism;
  const activeGdl = hasGdl(config.gdlId)
    ? getGdl(config.gdlId)
    : getDefaultGdlForTopology(config.topology);
  const topologyGdls = getGdlsForTopology(config.topology);
  const topologyCathodePresets = getCathodeAssemblyPresetsForTopology(config.topology);
  const resolvedOverrides = useMemo(
    () => resolveResearchOverrides(config.researchOverrides),
    [config.researchOverrides]
  );
  const anodeThicknessDomain = resolvedAnode.thicknessDomain;
  const contactRRange = CATHODE_RESEARCH_OVERRIDE_SPECS['cathode.contactResistanceOhm'].validRange;
  const activeOverrideCount = config.researchOverrides?.length ?? 0;
  const porousProps = useMemo(
    () => resolveAnodePorousProperties(config, resolvedOverrides),
    [config, resolvedOverrides]
  );
  const anodeOverridePaths: readonly CathodeResearchOverridePath[] = [
    'anode.porosity',
    'anode.tortuosity',
    'anode.volumetricAreaM2PerM3',
    'anode.effectiveConductivitySPerM',
    'anode.substrateDiffusivityM2PerS',
  ];
  const anodeOverrideCount = (config.researchOverrides ?? []).filter((ov) =>
    anodeOverridePaths.includes(resolveCanonicalOverridePath(ov.parameterPath) as CathodeResearchOverridePath)
  ).length;

  const refLoading = cathodeMat.referenceLoadingMgPerCm2.value;
  const isCoatedCathode = refLoading !== null && refLoading > 0;
  const activeLoading = isCoatedCathode
    ? Math.max(0, config.catalystLoadingMgPerCm2 ?? refLoading)
    : null;
  const loadingHalf =
    cathodeMat.utilizationHalfLoadingMgPerCm2.value ?? (isCoatedCathode ? refLoading * 0.3 : 1);
  const loadingFactor =
    isCoatedCathode && activeLoading !== null
      ? Kinetics.catalystLoadingUtilizationFactor(activeLoading, refLoading, loadingHalf)
      : null;
  const loadingSliderMax = isCoatedCathode
    ? Math.max(
        refLoading * 4,
        cathodeMat.validLoadingRangeMgPerCm2 ? cathodeMat.validLoadingRangeMgPerCm2[1] * 1.25 : refLoading * 4
      )
    : 2;
  const loadingSliderStep = loadingSliderMax <= 3 ? 0.05 : loadingSliderMax <= 15 ? 0.25 : 1;
  const isLoadingOutOfRange =
    isCoatedCathode &&
    activeLoading !== null &&
    activeLoading > 0 &&
    cathodeMat.validLoadingRangeMgPerCm2 !== null &&
    (activeLoading < cathodeMat.validLoadingRangeMgPerCm2[0] ||
      activeLoading > cathodeMat.validLoadingRangeMgPerCm2[1]);

  const catalogAlphaC = cathodeMat.transferCoefficientAlpha.value ?? 0.5;
  const activeAlphaC = resolvedOverrides.cathodeTransferCoefficientAlpha ?? catalogAlphaC;
  const cathodeDerivedTafelMv = deriveTafelSlopeMvPerDecade(activeAlphaC, config.temperatureK);
  const catalogGdlPorosity = activeGdl.porosity.value ?? 0.6;
  const activeGdlPorosity = resolvedOverrides.gdlPorosity ?? catalogGdlPorosity;
  const catalogGdlSat = activeGdl.defaultWaterSaturation.value ?? 0.12;
  const activeGdlSat = resolvedOverrides.gdlWaterSaturation ?? catalogGdlSat;
  const catalogContactR = config.topology === 'dual-chamber-hcell' ? 12 : 8;
  const activeContactR = resolvedOverrides.cathodeContactResistanceOhm ?? catalogContactR;

  const handleApplyCathodePreset = (presetId: string) => {
    if (!presetId) {
      sim.updateLiveConfig({ cathodeAssemblyPresetId: null });
      return;
    }
    const preset = getCathodeAssemblyPreset(presetId);
    sim.updateLiveConfig({
      cathodeAssemblyPresetId: preset.id,
      cathodeMaterialId: preset.catalystFormulationId,
      customCathodeProfile: null,
      catalystLoadingMgPerCm2: preset.catalystLoadingMgPerCm2,
      gdlId: preset.gdlId,
    });
  };

  const handleActivateCustomCathode = (revision: CustomCathodeProfileRevision) => {
    sim.updateLiveConfig({
      cathodeAssemblyPresetId: null,
      cathodeMaterialId: revision.profileId,
      customCathodeProfile: revision,
      catalystLoadingMgPerCm2: revision.solverParameters.coated
        ? revision.solverParameters.referenceLoadingMgPerCm2.value
        : null,
    });
  };

  const handleActivateCustomMembrane = (revision: CustomMembraneProfileRevision) => {
    sim.updateLiveConfig({
      membraneMaterialId: revision.profileId,
      customMembraneProfile: revision,
      membraneThicknessM: null,
    });
  };

  const handleCathodeMaterialChange = (nextId: string) => {
    if (isCustomCathodeId(nextId)) {
      const match =
        activeCustomCathodeRevisions.find((r) => r.profileId === nextId) ??
        (config.customCathodeProfile?.profileId === nextId ? config.customCathodeProfile : null);
      if (match) {
        handleActivateCustomCathode(match);
      }
      return;
    }
    const nextCat = getCathodeMaterial(nextId);
    sim.updateLiveConfig({
      cathodeAssemblyPresetId: null,
      cathodeMaterialId: nextId,
      customCathodeProfile: null,
      catalystLoadingMgPerCm2: nextCat.referenceLoadingMgPerCm2.value,
    });
  };

  const handleSetOverride = (path: CathodeResearchOverridePath, value: number) => {
    sim.updateLiveConfig({
      researchOverrides: upsertResearchOverride(config.researchOverrides, path, value),
    });
  };

  const handleResetOverride = (path: CathodeResearchOverridePath) => {
    sim.updateLiveConfig({
      researchOverrides: removeResearchOverride(config.researchOverrides, path),
    });
  };

  const handleResetAllOverrides = () => {
    sim.updateLiveConfig({ researchOverrides: undefined });
  };

  const handleFidelityChange = (fidelity: ModelFidelity) => {
    sim.updateLiveConfig({ fidelity });
  };

  const handleActivateCustomAnode = (revision: CustomAnodeProfileRevision) => {
    const domain = resolveAnodeThicknessDomain(revision.profileId, revision);
    const nextThicknessM = domain.adjustable
      ? domain.referenceThicknessM
      : domain.referenceThicknessM;
    sim.updateLiveConfig({
      anodeMaterialId: revision.profileId,
      customAnodeProfile: revision,
      anodeThicknessM: nextThicknessM,
      anodeThicknessState: domain.fixedState ?? domain.defaultState,
    });
  };

  const handleAnodeMaterialChange = (nextId: string) => {
    if (isCustomAnodeId(nextId)) {
      const match =
        activeCustomRevisions.find((r) => r.profileId === nextId) ??
        (config.customAnodeProfile?.profileId === nextId ? config.customAnodeProfile : null);
      if (match) {
        handleActivateCustomAnode(match);
      }
      return;
    }
    const domain = resolveAnodeThicknessDomain(nextId);
    if (!domain.adjustable) {
      sim.updateLiveConfig({
        anodeMaterialId: nextId,
        customAnodeProfile: null,
        anodeThicknessState: domain.fixedState ?? domain.defaultState,
        anodeThicknessM: domain.referenceThicknessM,
      });
    } else if (
      domain.adjustableRangeM &&
      (config.anodeThicknessM < domain.adjustableRangeM[0] ||
        config.anodeThicknessM > domain.adjustableRangeM[1])
    ) {
      sim.updateLiveConfig({
        anodeMaterialId: nextId,
        customAnodeProfile: null,
        anodeThicknessM: domain.referenceThicknessM,
      });
    } else {
      sim.updateLiveConfig({ anodeMaterialId: nextId, customAnodeProfile: null });
    }
  };

  const handleToggleOcv = () => {
    if (isOpenCircuit) {
      sim.updateLiveConfig({ externalResistanceOhm: lastFiniteResistanceOhm });
    } else {
      if (Number.isFinite(config.externalResistanceOhm)) {
        setLastFiniteResistanceOhm(config.externalResistanceOhm);
      }
      sim.updateLiveConfig({ externalResistanceOhm: Number.POSITIVE_INFINITY });
    }
  };

  return (
    <div className="panel-stack">
      {/* Workbench sub-tabs */}
      <div className="workbench-tabs" role="tablist">
        {(['parameters', 'analyze', 'validate', 'runs'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={activeTab === tab}
            className={activeTab === tab ? 'active' : ''}
            onClick={() => onTabChange(tab)}
          >
            {t.research.tabs[tab]}
            {tab === 'runs' && runs.length > 0 ? ` (${runs.length})` : ''}
          </button>
        ))}
      </div>

      {selectedPart && (
        <section className="card card-accent part-inspector-card" data-testid="part-inspector-card">
          <div className="row-between">
            <h4>{t.reactorParts[selectedPart]}</h4>
            <button
              type="button"
              className="btn-small"
              aria-label={t.reactorParts.closeInspector}
              onClick={onClearSelectedPart}
            >
              ×
            </button>
          </div>
          <p className="anatomy-text">{PART_EXPLANATIONS[locale][selectedPart]}</p>
        </section>
      )}

      {activeTab === 'parameters' && (
        <>
          <div className="setup-groups-bar" data-testid="setup-sections-bar">
            <span className="setup-groups-label">{mc.setupGroups.barLabel}</span>
            <button
              type="button"
              className="btn-small"
              data-testid="setup-toggle-all-btn"
              onClick={handleToggleAllSetupGroups}
            >
              {anySetupGroupOpen ? mc.setupGroups.collapseAll : mc.setupGroups.expandAll}
            </button>
          </div>

          {/* Operating conditions + corpus p10-p90 */}
          <section className="card" data-testid="setup-card-fidelity">
            <div className="setup-card-header">
              <h3>{t.research.fidelitySelector}</h3>
              <button
                type="button"
                className="btn-small setup-section-toggle"
                data-testid="setup-section-toggle-fidelity"
                aria-expanded={openSetupGroups.fidelity}
                onClick={() => toggleSetupGroup('fidelity')}
              >
                {openSetupGroups.fidelity ? mc.setupGroups.hideSection : mc.setupGroups.showSection}{' '}
                {openSetupGroups.fidelity ? '▴' : '▾'}
              </button>
            </div>
            {!openSetupGroups.fidelity && (
              <div className="setup-card-summary" data-testid="setup-section-summary-fidelity">
                {config.fidelity} ·{' '}
                {Number.isFinite(config.externalResistanceOhm)
                  ? formatResistanceLabel(config.externalResistanceOhm, t.units.ohms, locale)
                  : mc.setupGroups.openCircuitShort}{' '}
                · {formatFixedLocale(tempC, 0, locale)} {t.units.celsius} · pH{' '}
                {formatFixedLocale(config.ph, 1, locale)} · {formatFixedLocale(codMgL, 0, locale)}{' '}
                {t.units.mgPerL}
              </div>
            )}
            {openSetupGroups.fidelity && (
              <>
            <div
              className="segmented full-width fidelity-toggle"
              role="group"
              aria-label={t.research.fidelitySelector}
              aria-describedby="model-level-description"
            >
              <button
                type="button"
                data-fidelity="L0"
                className={config.fidelity === 'L0' ? 'active' : ''}
                aria-pressed={config.fidelity === 'L0'}
                onClick={() => handleFidelityChange('L0')}
              >
                {t.parameters.fidelityL0Option}
              </button>
              <button
                type="button"
                data-fidelity="L1"
                className={config.fidelity === 'L1' ? 'active' : ''}
                aria-pressed={config.fidelity === 'L1'}
                onClick={() => handleFidelityChange('L1')}
              >
                {t.parameters.fidelityL1Option}
              </button>
              <button
                type="button"
                data-fidelity="L2"
                className={config.fidelity === 'L2' ? 'active' : ''}
                aria-pressed={config.fidelity === 'L2'}
                onClick={() => handleFidelityChange('L2')}
              >
                {t.parameters.fidelityL2Option}
              </button>
            </div>

            <small
              id="model-level-description"
              className="catalog-note"
              aria-live="polite"
            >
              {t.parameters.fidelityDescriptions[config.fidelity]}
            </small>
            <div className="row-between">
              <span className="field-sub-label">{t.parameters.fidelityParameterStatus}</span>
              <span className="pill">{t.research.provenanceTags[config.provenance]}</span>
            </div>

            <h3 style={{ marginTop: 8 }}>{t.research.sections.operating}</h3>
            {isL0 && <div className="inline-info">{t.parameters.l0ControlsDisabledNote}</div>}

            <div
              className={`segmented full-width ${isL0 ? 'control-disabled' : ''}`}
              role="group"
              aria-label={t.parameters.operationMode}
              style={{ marginTop: 8 }}
            >
              <button
                type="button"
                disabled={isL0}
                className={!isContinuous ? 'active' : ''}
                aria-pressed={!isContinuous}
                onClick={() => sim.updateLiveConfig({ flowRateM3PerS: 0 })}
              >
                {t.parameters.batchMode}
              </button>
              <button
                type="button"
                disabled={isL0}
                className={isContinuous ? 'active' : ''}
                aria-pressed={isContinuous}
                onClick={() =>
                  sim.updateLiveConfig({ flowRateM3PerS: config.anodeVolumeM3 / (16 * 3600) })
                }
              >
                {t.parameters.continuousMode}
              </button>
            </div>

            <ExternalLoadControl
              externalResistanceOhm={config.externalResistanceOhm}
              lastFiniteResistanceOhm={lastFiniteResistanceOhm}
              isOpenCircuit={isOpenCircuit}
              isL0={isL0}
              deriveInternalResistance={config.deriveInternalResistance}
              ohmicResistanceOhm={snapshot.outputs.ohmicResistanceOhm}
              onChangeResistance={(nextResistance) => {
                if (Number.isFinite(nextResistance)) {
                  setLastFiniteResistanceOhm(nextResistance);
                }
                sim.updateLiveConfig({ externalResistanceOhm: nextResistance });
              }}
              onToggleOpenCircuit={handleToggleOcv}
              t={t}
              locale={locale}
            />

            {isL0 && (
              <label className="slider-field">
                <div className="slider-header">
                  <span>{t.parameters.manualInternalResistance}</span>
                  <strong>
                    {Math.round(config.internalResistanceOhm)} {t.units.ohms}
                  </strong>
                </div>
                <input
                  type="range"
                  data-testid="manual-r-int-slider"
                  min={5}
                  max={500}
                  step={5}
                  value={config.internalResistanceOhm}
                  onChange={(e) =>
                    sim.updateLiveConfig({ internalResistanceOhm: Number(e.target.value) })
                  }
                />
              </label>
            )}

            <label className={`slider-field ${isL0 ? 'control-disabled' : ''}`}>
              <div className="slider-header">
                <span>{t.parameters.temperature}</span>
                <strong>
                  {formatFixedLocale(tempC, 1, locale)} {t.units.celsius} (
                  {formatFixedLocale(roundedKelvin, 1, locale)} {t.units.kelvin})
                </strong>
              </div>
              <input
                type="range"
                min={10}
                max={45}
                step={0.5}
                disabled={isL0}
                value={tempC}
                onChange={(e) =>
                  sim.updateLiveConfig({
                    temperatureK: UnitConversions.celsiusToKelvin(Number(e.target.value)),
                  })
                }
              />
              <CorpusRangeHint
                range={CORPUS_RANGES.temperatureC}
                snapLabel={t.parameters.snapMedian}
                disabled={isL0}
                locale={locale}
                onSnapMedian={() =>
                  sim.updateLiveConfig({
                    temperatureK: UnitConversions.celsiusToKelvin(CORPUS_RANGES.temperatureC.p50),
                  })
                }
              />
            </label>

            <label className={`slider-field ${isL0 ? 'control-disabled' : ''}`}>
              <div className="slider-header">
                <span>{isHCell ? t.parameters.ph : t.parameters.bulkPh}</span>
                <strong>{formatFixedLocale(config.ph, 1, locale)}</strong>
              </div>
              <input
                type="range"
                aria-label={isHCell ? t.parameters.ph : t.parameters.bulkPh}
                data-testid="anolyte-ph-slider"
                min={4.5}
                max={9.5}
                step={0.1}
                disabled={isL0}
                value={config.ph}
                onChange={(e) => sim.updateLiveConfig({ ph: Number(e.target.value) })}
              />
              <CorpusRangeHint
                range={CORPUS_RANGES.ph}
                snapLabel={t.parameters.snapMedian}
                disabled={isL0}
                locale={locale}
                onSnapMedian={() => sim.updateLiveConfig({ ph: CORPUS_RANGES.ph.p50 })}
              />
              {!isHCell && !isL0 && (
                <small className="catalog-note" data-testid="single-chamber-ph-note">
                  {t.parameters.singleChamberPhNote} (dE<sub>emf</sub>/dpH ≈{' '}
                  {uniformPhEmfSlopeMvPerPh >= 0 ? '+' : '−'}
                  {formatFixedLocale(Math.abs(uniformPhEmfSlopeMvPerPh), 1, locale)}{' '}
                  {t.units.millivolts}/pH; f
                  <sub>bio</sub>={formatFixedLocale(snapshot.biologicalPhActivityFactor * 100, 0, locale)}
                  %)
                </small>
              )}
            </label>

            {isHCell && (
              <div
                className={`slider-field compact-subcontrol ${isL0 ? 'control-disabled' : ''}`}
                data-testid="catholyte-ph-control"
              >
                <div className="slider-header">
                  <span>{t.parameters.catholytePh}</span>
                  <div className="header-right-inline">
                    <strong>{formatFixedLocale(config.catholytePh, 1, locale)}</strong>
                    <button
                      type="button"
                      className="btn-snap"
                      data-testid="match-ph-btn"
                      disabled={isL0}
                      onClick={() => sim.updateLiveConfig({ catholytePh: config.ph })}
                    >
                      {t.parameters.matchAnolytePh}
                    </button>
                  </div>
                </div>
                <input
                  type="range"
                  aria-label={t.parameters.catholytePh}
                  data-testid="catholyte-ph-slider"
                  min={2.0}
                  max={12.0}
                  step={0.1}
                  disabled={isL0}
                  value={config.catholytePh}
                  onChange={(e) => sim.updateLiveConfig({ catholytePh: Number(e.target.value) })}
                />
                <div className="ph-gradient-row" data-testid="hcell-ph-gradient-readout">
                  <span className="corpus-hint-text">
                    {t.parameters.hcellPhGradientPrefix} (pH<sub>c</sub> − pH<sub>a</sub>):{' '}
                    <strong>
                      {hcellDeltaPh >= 0
                        ? `+${formatFixedLocale(hcellDeltaPh, 1, locale)}`
                        : formatFixedLocale(hcellDeltaPh, 1, locale)}
                    </strong>
                  </span>
                  <span className="prov-chip">
                    ΔE<sub>emf</sub>{' '}
                    {hcellNernstShiftMv >= 0
                      ? `+${formatFixedLocale(hcellNernstShiftMv, 1, locale)}`
                      : formatFixedLocale(hcellNernstShiftMv, 1, locale)}{' '}
                    {t.units.millivolts}
                  </span>
                </div>
              </div>
            )}

            <label className={`slider-field ${isL0 ? 'control-disabled' : ''}`}>
              <div className="slider-header">
                <span>{t.parameters.initialCod}</span>
                <strong>
                  {codMgL.toFixed(0)} {t.units.mgPerL}
                </strong>
              </div>
              <input
                type="range"
                data-testid="initial-cod-slider"
                min={100}
                max={4000}
                step={50}
                disabled={isL0}
                value={codMgL}
                onChange={(e) => {
                  const kgPerM3 = UnitConversions.mgPerLToKgPerM3(Number(e.target.value));
                  sim.updateLiveConfig({
                    initialCodKgPerM3: kgPerM3,
                    influentCodKgPerM3: kgPerM3,
                  });
                }}
              />
              <CorpusRangeHint
                range={CORPUS_RANGES.codMgL}
                snapLabel={t.parameters.snapMedian}
                disabled={isL0}
                locale={locale}
                onSnapMedian={() => {
                  const kgPerM3 = UnitConversions.mgPerLToKgPerM3(CORPUS_RANGES.codMgL.p50);
                  sim.updateLiveConfig({
                    initialCodKgPerM3: kgPerM3,
                    influentCodKgPerM3: kgPerM3,
                  });
                }}
              />
            </label>

            {!isL0 && isContinuous && (
              <label className="slider-field">
                <div className="slider-header">
                  <span>{t.parameters.influentCod}</span>
                  <strong>
                    {influentCodMgL.toFixed(0)} {t.units.mgPerL}
                  </strong>
                </div>
                <input
                  type="range"
                  data-testid="influent-cod-slider"
                  min={100}
                  max={4000}
                  step={50}
                  value={influentCodMgL}
                  onChange={(e) =>
                    sim.updateLiveConfig({
                      influentCodKgPerM3: UnitConversions.mgPerLToKgPerM3(Number(e.target.value)),
                    })
                  }
                />
              </label>
            )}

            <div
              className={`slider-field ${isL0 || !config.deriveInternalResistance ? 'control-disabled' : ''}`}
            >
              <div className="slider-header">
                <span>{t.parameters.electrolyteConductivity}</span>
                <strong>
                  {formatFixedLocale(config.electrolyteConductivitySPerM, 2, locale)}{' '}
                  {t.units.siemensPerM}
                </strong>
              </div>
              <input
                type="range"
                aria-label={t.parameters.electrolyteConductivity}
                data-testid="conductivity-slider"
                min={0.15}
                max={2.5}
                step={0.05}
                disabled={isL0 || !config.deriveInternalResistance}
                value={config.electrolyteConductivitySPerM}
                onChange={(e) =>
                  sim.updateLiveConfig({ electrolyteConductivitySPerM: Number(e.target.value) })
                }
              />
              <div className="compact-subcontrol">
                <div
                  className="segmented full-width compact-toggle"
                  role="group"
                  aria-label={t.parameters.conductivityBasisLabel}
                  data-testid="conductivity-basis-toggle"
                >
                  <button
                    type="button"
                    disabled={isL0 || !config.deriveInternalResistance}
                    data-basis="reference_25C"
                    className={config.conductivityBasis === 'reference_25C' ? 'active' : ''}
                    aria-pressed={config.conductivityBasis === 'reference_25C'}
                    onClick={() => sim.updateLiveConfig({ conductivityBasis: 'reference_25C' })}
                  >
                    {t.parameters.conductivityBasisRef25}
                  </button>
                  <button
                    type="button"
                    disabled={isL0 || !config.deriveInternalResistance}
                    data-basis="measured_at_operating_T"
                    className={
                      config.conductivityBasis === 'measured_at_operating_T' ? 'active' : ''
                    }
                    aria-pressed={config.conductivityBasis === 'measured_at_operating_T'}
                    onClick={() =>
                      sim.updateLiveConfig({ conductivityBasis: 'measured_at_operating_T' })
                    }
                  >
                    {t.parameters.conductivityBasisOperatingT}
                  </button>
                </div>
                <div className="ph-gradient-row" data-testid="effective-conductivity-readout">
                  <span className="corpus-hint-text">
                    {t.parameters.effectiveConductivityLabel}:{' '}
                    <strong>
                      {formatFixedLocale(effectiveConductivity, 3, locale)} {t.units.siemensPerM}
                    </strong>{' '}
                    (
                    {config.conductivityBasis === 'reference_25C'
                      ? t.parameters.conductivityArrheniusNote
                      : t.parameters.conductivityDirectNote}
                    )
                  </span>
                  <span
                    className={`prov-status-badge ${
                      config.conductivityBasis === 'reference_25C'
                        ? 'prov-status-literature_range'
                        : 'prov-status-measured'
                    }`}
                  >
                    {config.conductivityBasis === 'reference_25C'
                      ? t.research.provenanceInspector.statuses.literature_range
                      : t.research.provenanceInspector.statuses.measured}
                  </span>
                </div>
              </div>
            </div>
              </>
            )}
          </section>

          {/* Materials catalog (Messai-io/MESS-Materials CC BY 4.0) */}
          <section className="card" data-testid="materials-card">
            <div className="setup-card-header">
              <h3>{t.research.sections.materials}</h3>
              <button
                type="button"
                className="btn-small setup-section-toggle"
                data-testid="setup-section-toggle-materials"
                aria-expanded={openSetupGroups.materials}
                onClick={() => toggleSetupGroup('materials')}
              >
                {openSetupGroups.materials ? mc.setupGroups.hideSection : mc.setupGroups.showSection}{' '}
                {openSetupGroups.materials ? '▴' : '▾'}
              </button>
            </div>
            {!openSetupGroups.materials && (
              <div className="setup-card-summary" data-testid="setup-section-summary-materials">
                {anodeDisplay.name} · {cathodeDisplay.name}
                {isCoatedCathode &&
                activeLoading !== null &&
                !cathodeDisplay.name.includes(
                  `${formatCompactLocaleNumber(activeLoading, locale)} ${t.units.mgPerCm2}`
                )
                  ? ` (${formatCompactLocaleNumber(activeLoading, locale)} ${t.units.mgPerCm2})`
                  : ''}{' '}
                · {membraneLabel}
              </div>
            )}
            <div className="row-between" style={{ gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
              <button
                type="button"
                className={`btn-small custom-mat-toggle-btn quick-custom-trigger-btn ${quickCustomOpen ? 'active' : ''}`}
                data-testid="toggle-quick-custom-material-btn"
                aria-expanded={quickCustomOpen}
                onClick={() => {
                  setQuickCustomOpen((v) => {
                    const next = !v;
                    if (next) {
                      setOpenSetupGroups((prev) => ({ ...prev, materials: true }));
                    }
                    return next;
                  });
                }}
              >
                {quickCustomOpen
                  ? t.parameters.customMaterialActions.closeCustomCreator
                  : t.parameters.customMaterialActions.addCustomMaterial}
              </button>
            </div>

            <CustomPersistenceBanner
              persistenceState={customPersistence}
              onRetry={handleRetryCustomLibrary}
              onExportRecovery={handleExportCustomRecovery}
              t={t}
            />

            {openSetupGroups.materials && (
              <>
            <div ref={quickCustomAnchorRef}>
              {quickCustomOpen && (
                <QuickCustomMaterialPanel
                  activeTab={quickCustomTab}
                  onChangeTab={setQuickCustomTab}
                  config={config}
                  t={t}
                  locale={locale}
                  anodeLibrary={customAnodeLibrary}
                  cathodeLibrary={customCathodeLibrary}
                  membraneLibrary={customMembraneLibrary}
                  onUpdateAnodeLibrary={handleUpdateCustomLibrary}
                  onUpdateCathodeLibrary={handleUpdateCustomCathodeLibrary}
                  onUpdateMembraneLibrary={handleUpdateCustomMembraneLibrary}
                  persistenceState={customPersistence}
                  onRetryPersist={handleRetryCustomLibrary}
                  onExportRecovery={handleExportCustomRecovery}
                  suppressEmbeddedPersistenceBanner
                  onActivateCustomAnode={handleActivateCustomAnode}
                  onActivateCustomCathode={handleActivateCustomCathode}
                  onActivateCustomMembrane={handleActivateCustomMembrane}
                  onDeactivateActiveAnode={() => handleAnodeMaterialChange('carbon-felt')}
                  onDeactivateActiveCathode={() => handleCathodeMaterialChange('pt-c')}
                  onDeactivateActiveMembrane={() =>
                    sim.updateLiveConfig({
                      membraneMaterialId: isHCell ? 'nafion-117' : 'membraneless',
                      customMembraneProfile: null,
                      membraneThicknessM: null,
                    })
                  }
                  onSwitchFidelity={handleFidelityChange}
                  onOpenAdvancedAnodeWorkbench={() => {
                    setQuickCustomOpen(false);
                    setCustomWorkbenchOpen(true);
                  }}
                  onClose={() => setQuickCustomOpen(false)}
                />
              )}
            </div>

            <SeparatorSelector
              config={config}
              t={t}
              locale={locale}
              disabled={isL0}
              onUpdate={(patch) => sim.updateLiveConfig(patch)}
              customMembranes={activeCustomMembraneRevisions}
              onOpenCustomMembrane={() => openQuickCustomCreator('membrane')}
            />

            <div className={`select-field ${isL0 ? 'control-disabled' : ''}`}>
              <div className="custom-mat-toggle-row">
                <label htmlFor="select-anode-material">{t.parameters.anodeMaterial}</label>
                <button
                  type="button"
                  className="btn-small custom-mat-toggle-btn"
                  data-testid="open-custom-anode-btn"
                  aria-label={t.parameters.customMaterialActions.addCustomAnodeAria}
                  onClick={() => openQuickCustomCreator('anode')}
                >
                  {t.parameters.customMaterialActions.addCustom}
                </button>
              </div>
              <select
                id="select-anode-material"
                disabled={isL0}
                value={config.anodeMaterialId}
                onChange={(e) => handleAnodeMaterialChange(e.target.value)}
              >
                {activeCustomRevisions.length > 0 ||
                (resolvedAnode.isCustom && resolvedAnode.customProfile) ? (
                  <optgroup label={customMaterialsDict.sectionTitle}>
                    {activeCustomRevisions.map((rev) => (
                      <option key={rev.profileId} value={rev.profileId}>
                        {formatCustomMaterialDisplayName(rev.name)}
                      </option>
                    ))}
                    {resolvedAnode.isCustom &&
                      resolvedAnode.customProfile &&
                      !activeCustomRevisions.some(
                        (r) => r.profileId === resolvedAnode.customProfile?.profileId
                      ) && (
                        <option
                          key={resolvedAnode.customProfile.profileId}
                          value={resolvedAnode.customProfile.profileId}
                        >
                          {formatCustomMaterialDisplayName(resolvedAnode.customProfile.name)}
                        </option>
                      )}
                  </optgroup>
                ) : null}
                <optgroup label={t.research.sections.materials}>
                  {ANODE_MATERIALS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {t.research.materialLabels.anodes[m.id]?.name ?? m.name}
                    </option>
                  ))}
                </optgroup>
              </select>

              {resolvedAnode.isCustom && resolvedAnode.customProfile && (
                <div
                  className="custom-mat-badges"
                  style={{ marginTop: 5 }}
                  data-testid="active-custom-anode-badge"
                  data-profile-id={resolvedAnode.customProfile.profileId}
                  data-revision-id={resolvedAnode.customProfile.revisionId}
                  data-revision-number={resolvedAnode.customProfile.revisionNumber}
                  data-content-hash={resolvedAnode.customProfile.contentHash}
                >
                  <span className="prov-status-badge prov-status-measured">
                    {customMaterialsDict.activeCustomBadge}
                  </span>
                  {resolvedAnode.customProfile.isIllustrativeTemplate && (
                    <span className="prov-status-badge prov-status-illustrative">
                      {customMaterialsDict.illustrativeTemplateBadge}
                    </span>
                  )}
                  <details
                    className="custom-rev-details"
                    data-testid="active-custom-anode-details"
                  >
                    <summary>{t.parameters.customMaterialActions.versionDetailsToggle}</summary>
                    <span>
                      {formatCustomRevisionMetadata(resolvedAnode.customProfile, locale)}
                    </span>
                  </details>
                </div>
              )}

              {resolvedAnode.isCustom && resolvedAnode.inheritedParameters.length > 0 && (
                <div className="custom-mat-inherited-note" style={{ marginTop: 4 }} data-testid="active-custom-inherited-note">
                  {customMaterialsDict.inheritedBannerTitle} (
                  {resolvedAnode.customProfile?.fallbackReferenceAnodeId}):{' '}
                  {resolvedAnode.inheritedParameters.map((p) => p.key).join(', ')}
                </div>
              )}

              <button
                type="button"
                className="link-button"
                data-testid="open-custom-materials-btn"
                aria-expanded={customWorkbenchOpen}
                onClick={() => setCustomWorkbenchOpen((prev) => !prev)}
              >
                {customWorkbenchOpen
                  ? customMaterialsDict.closeWorkbenchBtn
                  : `${t.parameters.customMaterialActions.advancedAnodeWorkbench} →`}
              </button>

              {customWorkbenchOpen && (
                <Suspense
                  fallback={
                    <div className="research-tab-loading" role="status">
                      {t.research.loadingTabLabel}
                    </div>
                  }
                >
                  <LazyCustomMaterialsPanel
                    library={customAnodeLibrary}
                    onUpdateLibrary={handleUpdateCustomLibrary}
                    persistenceState={customPersistence}
                    onRetryPersist={handleRetryCustomLibrary}
                    onExportRecovery={handleExportCustomRecovery}
                    suppressEmbeddedPersistenceBanner
                    config={config}
                    onActivateCustomAnode={handleActivateCustomAnode}
                    onSwitchToAirCathode={
                      isHCell
                        ? () =>
                            sim.updateLiveConfig({
                              topology: 'air-cathode-mfc',
                              gdlId: 'ptfe-4dl',
                              membraneMaterialId: 'membraneless',
                            })
                        : undefined
                    }
                    t={t}
                    locale={locale}
                  />
                </Suspense>
              )}
              <small className="catalog-note">
                {anodeDisplay.description} — <em>{anodeMat.reference}</em>
              </small>
              {anodeDisplay.warnings.length > 0 && (
                <div className="inline-warn">{anodeDisplay.warnings[0]}</div>
              )}
              <ProvenanceDrawer
                testId="provenance-drawer-anode"
                t={t}
                locale={locale}
                badgeText={t.research.provenanceInspector.structureClasses[anodeMat.structureClass]}
                metaItems={[
                  {
                    label: t.research.provenanceInspector.structureLabel,
                    value: t.research.provenanceInspector.structureClasses[anodeMat.structureClass],
                  },
                ]}
                rows={[
                  {
                    key: 'bioAccessibleAreaFactor',
                    label: t.research.provenanceInspector.fields.bioAccessibleArea,
                    quantity: anodeMat.bioAccessibleAreaFactor,
                  },
                  {
                    key: 'betSpecificAreaM2PerG',
                    label: t.research.provenanceInspector.fields.betArea,
                    quantity: anodeMat.betSpecificAreaM2PerG,
                  },
                  {
                    key: 'volumetricSurfaceAreaM2PerM3',
                    label: t.research.provenanceInspector.fields.volumetricArea,
                    quantity: anodeMat.volumetricSurfaceAreaM2PerM3,
                  },
                  {
                    key: 'porosity',
                    label: t.research.provenanceInspector.fields.porosity,
                    quantity: anodeMat.porosity,
                  },
                  {
                    key: 'bulkSolidConductivitySPerM',
                    label: t.research.provenanceInspector.fields.bulkConductivity,
                    quantity: anodeMat.bulkSolidConductivitySPerM,
                  },
                  {
                    key: 'effectivePorousConductivitySPerM',
                    label: t.research.provenanceInspector.fields.effectivePorousConductivity,
                    quantity: anodeMat.effectivePorousConductivitySPerM,
                  },
                  {
                    key: 'wettingContactAngleDeg',
                    label: t.research.provenanceInspector.fields.wettingAngle,
                    quantity: anodeMat.wettingContactAngleDeg,
                  },
                  {
                    key: 'biocompatibility',
                    label: t.research.provenanceInspector.fields.biocompatibility,
                    quantity: anodeMat.biocompatibility,
                  },
                  {
                    key: 'attachmentAffinity',
                    label: t.research.provenanceInspector.fields.attachmentAffinity,
                    quantity: anodeMat.attachmentAffinity,
                  },
                  {
                    key: 'areaSpecificResistanceOhmM2',
                    label: t.research.provenanceInspector.fields.projectedAsr,
                    quantity: anodeMat.areaSpecificResistanceOhmM2,
                  },
                  {
                    key: 'exchangeCurrentDensityApm2',
                    label: t.research.provenanceInspector.fields.projectedI0,
                    quantity: anodeMat.exchangeCurrentDensityApm2,
                  },
                  {
                    key: 'reportedPeakPowerContextMWPerM2',
                    label: t.research.provenanceInspector.fields.contextPeakPower,
                    quantity: anodeMat.reportedPeakPowerContextMWPerM2,
                  },
                ]}
                footerSource={anodeMat.reference}
                footerLicense={formatMaterialLicense(anodeMat.license, anodeMat.reference)}
              />
            </div>

            <div className={`select-field ${isL0 ? 'control-disabled' : ''}`}>
              <label htmlFor="select-surface-treatment">{t.parameters.surfaceTreatment}</label>
              <select
                id="select-surface-treatment"
                disabled={isL0}
                value={config.surfaceTreatmentId}
                onChange={(e) => sim.updateLiveConfig({ surfaceTreatmentId: e.target.value })}
              >
                {ANODE_SURFACE_TREATMENTS.map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {t.research.materialLabels.treatments[tr.id]?.name ?? tr.name}
                  </option>
                ))}
              </select>
              <small className="catalog-note" data-testid="treatment-note">
                {t.research.materialLabels.treatments[treatment.id]?.description ?? treatment.effect} (
                {t.parameters.treatmentAreaShort} ×
                {formatLocaleNumber(treatment.accessibleAreaMultiplier.value ?? 1, locale)},{' '}
                {t.parameters.treatmentBioShort} ×
                {formatLocaleNumber(treatment.attachmentBiocompatFactor.value ?? 1, locale)}).{' '}
                {treatment.id !== 'none' && `${t.research.materialLabels.treatmentMultiplierCaveat} `}
                {t.parameters.cathodeTreatmentDeferredNote}
              </small>
              <ProvenanceDrawer
                testId="provenance-drawer-treatment"
                t={t}
                locale={locale}
                badgeText={t.research.provenanceInspector.scopes[treatment.scope]}
                metaItems={[
                  {
                    label: t.research.provenanceInspector.scopeLabel,
                    value: t.research.provenanceInspector.scopes[treatment.scope],
                  },
                ]}
                rows={[
                  {
                    key: 'accessibleAreaMultiplier',
                    label: t.research.provenanceInspector.fields.treatmentAreaFactor,
                    quantity: treatment.accessibleAreaMultiplier,
                  },
                  {
                    key: 'resistanceFactor',
                    label: t.research.provenanceInspector.fields.treatmentResistanceFactor,
                    quantity: treatment.resistanceFactor,
                  },
                  {
                    key: 'attachmentBiocompatFactor',
                    label: t.research.provenanceInspector.fields.treatmentBioFactor,
                    quantity: treatment.attachmentBiocompatFactor,
                  },
                ]}
                footerSource={treatment.reference}
                footerLicense={treatment.license}
              />
            </div>

            <div className={`select-field ${isL0 ? 'control-disabled' : ''}`}>
              <div className="custom-mat-toggle-row">
                <label htmlFor="select-cathode-material">{t.parameters.cathodeMaterial}</label>
                <button
                  type="button"
                  className="btn-small custom-mat-toggle-btn"
                  data-testid="open-custom-cathode-btn"
                  aria-label={t.parameters.customMaterialActions.addCustomCathodeAria}
                  onClick={() => openQuickCustomCreator('cathode')}
                >
                  {t.parameters.customMaterialActions.addCustom}
                </button>
              </div>
              {(() => {
                const topologyCathodes = getCathodesForTopology(config.topology);
                const visibleBuiltInCathodes =
                  !isCustomCathodeActive &&
                  !topologyCathodes.some((m) => m.id === config.cathodeMaterialId)
                    ? [
                        ...topologyCathodes,
                        ...CATHODE_MATERIALS.filter((m) => m.id === config.cathodeMaterialId),
                      ]
                    : topologyCathodes;
                const bareCathodes = visibleBuiltInCathodes.filter(
                  (m) => m.referenceLoadingMgPerCm2.value === null && m.chemistryClass !== 'biocathode'
                );
                const catalyzedCathodes = visibleBuiltInCathodes.filter(
                  (m) => m.referenceLoadingMgPerCm2.value !== null || m.chemistryClass === 'biocathode'
                );
                const cathodeSupport = getCathodeTopologySupport(
                  config.cathodeMaterialId,
                  config.topology,
                  config.customCathodeProfile
                );
                const sharedCathodeRecord = isCustomCathodeActive
                  ? null
                  : findSharedMaterialByRoleCatalogId('cathode', config.cathodeMaterialId);

                return (
                  <>
                    <select
                      id="select-cathode-material"
                      data-testid="cathode-catalyst-select"
                      disabled={isL0}
                      value={config.cathodeMaterialId}
                      onChange={(e) => handleCathodeMaterialChange(e.target.value)}
                    >
                      {(activeCustomCathodeRevisions.length > 0 || isCustomCathodeActive) && (
                        <optgroup
                          label={
                            locale === 'pl' ? 'Własne materiały katody' : 'Custom cathode materials'
                          }
                        >
                          {activeCustomCathodeRevisions.map((rev) => (
                            <option key={rev.profileId} value={rev.profileId}>
                              {formatCustomMaterialDisplayName(rev.name)}
                            </option>
                          ))}
                          {isCustomCathodeActive &&
                            config.customCathodeProfile &&
                            !activeCustomCathodeRevisions.some(
                              (r) => r.profileId === config.customCathodeProfile?.profileId
                            ) && (
                              <option
                                key={config.customCathodeProfile.profileId}
                                value={config.customCathodeProfile.profileId}
                              >
                                {formatCustomMaterialDisplayName(config.customCathodeProfile.name)}
                              </option>
                            )}
                        </optgroup>
                      )}
                      {bareCathodes.length > 0 && (
                        <optgroup label={t.parameters.sharedLibrary.cathodeBareGroup}>
                          {bareCathodes.map((m) => (
                            <option key={m.id} value={m.id}>
                              {t.research.materialLabels.cathodes[m.id]?.name ?? m.name}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {catalyzedCathodes.length > 0 && (
                        <optgroup label={t.parameters.sharedLibrary.cathodeCatalyzedGroup}>
                          {catalyzedCathodes.map((m) => (
                            <option key={m.id} value={m.id}>
                              {t.research.materialLabels.cathodes[m.id]?.name ?? m.name}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>

                    {(sharedCathodeRecord || cathodeSupport.isBareElectrode) &&
                      !isCustomCathodeActive && (
                        <div
                          className="shared-lib-provenance-row"
                          data-testid="cathode-shared-provenance-notice"
                          data-shared-material-id={sharedCathodeRecord?.id ?? undefined}
                        >
                          <span
                            className={`prov-status-badge ${
                              sharedCathodeRecord?.cathodeRole.provenanceBadge === 'literature_backed'
                                ? 'prov-status-literature_range'
                                : 'prov-status-illustrative'
                            }`}
                          >
                            {sharedCathodeRecord?.cathodeRole.provenanceBadge === 'literature_backed'
                              ? t.parameters.sharedLibrary.provenanceLiterature
                              : t.parameters.sharedLibrary.provenanceIllustrative}
                          </span>
                          {cathodeSupport.isBareElectrode && (
                            <small className="catalog-note" style={{ margin: 0 }}>
                              {t.parameters.sharedLibrary.bareRoleNotice}
                            </small>
                          )}
                        </div>
                      )}

                    {(!cathodeSupport.supported || cathodeSupport.caveat) && (
                      <div
                        className="inline-warn"
                        role="status"
                        data-testid="cathode-topology-caveat"
                      >
                        {!cathodeSupport.supported
                          ? t.parameters.sharedLibrary.submergedOnlyWarning
                          : config.cathodeMaterialId === 'bare-carbon-felt' &&
                              config.topology === 'air-cathode-mfc'
                            ? t.parameters.sharedLibrary.airCathodeBareFeltCaveat
                            : cathodeSupport.caveat}
                      </div>
                    )}
                  </>
                );
              })()}
              {isCustomCathodeActive && config.customCathodeProfile && (
                <div
                  className="custom-mat-badges"
                  style={{ marginTop: 5 }}
                  data-testid="active-custom-cathode-badge"
                  data-profile-id={config.customCathodeProfile.profileId}
                  data-revision-id={config.customCathodeProfile.revisionId}
                  data-revision-number={config.customCathodeProfile.revisionNumber}
                  data-content-hash={config.customCathodeProfile.contentHash}
                >
                  <span className="prov-status-badge prov-status-measured">
                    {locale === 'pl' ? 'Własna katoda' : 'Custom cathode'}
                  </span>
                  <details
                    className="custom-rev-details"
                    data-testid="active-custom-cathode-details"
                  >
                    <summary>{t.parameters.customMaterialActions.versionDetailsToggle}</summary>
                    <span>
                      {formatCustomRevisionMetadata(config.customCathodeProfile, locale)}
                    </span>
                  </details>
                </div>
              )}
              <small className="catalog-note">
                {cathodeDisplay.description} — <em>{cathodeMat.reference}</em>
              </small>
              {cathodeDisplay.warnings.length > 0 && (
                <div className="inline-warn">{cathodeDisplay.warnings[0]}</div>
              )}

              {/* Catalyst Loading control (explicitly disabled/N/A for monolithic bare electrodes) */}
              {isCoatedCathode && activeLoading !== null ? (
                <div className={`slider-field compact-subcontrol ${isL0 ? 'control-disabled' : ''}`}>
                  <div className="slider-header">
                    <span>{t.parameters.catalystLoading}</span>
                    <div className="header-right-inline">
                      <strong>
                        {formatFixedLocale(activeLoading, loadingSliderStep < 0.1 ? 2 : 1, locale)}{' '}
                        {t.units.mgPerCm2}
                      </strong>
                      {loadingFactor !== null && (
                        <span className="prov-chip" data-testid="loading-factor-chip">
                          f={formatFixedLocale(loadingFactor, 2, locale)}
                        </span>
                      )}
                      <button
                        type="button"
                        className="btn-snap"
                        disabled={isL0}
                        onClick={() =>
                          sim.updateLiveConfig({
                            cathodeAssemblyPresetId: null,
                            catalystLoadingMgPerCm2: refLoading,
                          })
                        }
                      >
                        {t.parameters.catalystLoadingRefSnap}
                      </button>
                    </div>
                  </div>
                  <input
                    type="range"
                    aria-label={t.parameters.catalystLoading}
                    data-testid="catalyst-loading-slider"
                    min={0}
                    max={loadingSliderMax}
                    step={loadingSliderStep}
                    disabled={isL0}
                    value={activeLoading}
                    onChange={(e) =>
                      sim.updateLiveConfig({
                        cathodeAssemblyPresetId: null,
                        catalystLoadingMgPerCm2: Number(e.target.value),
                      })
                    }
                  />
                  {cathodeMat.validLoadingRangeMgPerCm2 && (
                    <div className="corpus-hint-row">
                      <span className="corpus-hint-text">
                        {t.research.provenanceInspector.fields.catalystLoading}:{' '}
                        {formatCompactLocaleNumber(refLoading, locale)} {t.units.mgPerCm2} [
                        {formatCompactLocaleNumber(cathodeMat.validLoadingRangeMgPerCm2[0], locale)}–
                        {formatCompactLocaleNumber(cathodeMat.validLoadingRangeMgPerCm2[1], locale)}]
                      </span>
                      <span
                        className={`prov-status-badge prov-status-${cathodeMat.referenceLoadingMgPerCm2.status}`}
                      >
                        {t.research.provenanceInspector.statuses[cathodeMat.referenceLoadingMgPerCm2.status]}
                      </span>
                    </div>
                  )}
                  {activeLoading <= 0 && (
                    <div className="inline-info" data-testid="loading-bare-recovery-note">
                      {t.parameters.catalystLoadingBareRecovery}
                    </div>
                  )}
                  {isLoadingOutOfRange && (
                    <div className="inline-warn">{t.warnings.catalystLoadingOutOfRange}</div>
                  )}
                </div>
              ) : (
                <div className="inline-info" data-testid="loading-na-note">
                  {t.parameters.catalystLoadingNotApplicable}
                </div>
              )}

              <ProvenanceDrawer
                testId="provenance-drawer-cathode"
                t={t}
                locale={locale}
                badgeText={t.research.provenanceInspector.chemistryClasses[cathodeMat.chemistryClass]}
                metaItems={[
                  {
                    label: t.research.provenanceInspector.formulationLabel,
                    value: cathodeDisplay.formulationName ?? cathodeMat.formulationName,
                  },
                  {
                    label: t.research.provenanceInspector.supportLabel,
                    value: cathodeDisplay.supportMaterial ?? cathodeMat.supportMaterial,
                  },
                  {
                    label: t.research.provenanceInspector.preparationLabel,
                    value: cathodeDisplay.preparationMethod ?? cathodeMat.preparationMethod,
                  },
                  {
                    label: t.research.provenanceInspector.orrPathwayLabel,
                    value:
                      cathodeMat.orrElectronPathway === 'mixed_2_4'
                        ? '2e⁻ / 4e⁻'
                        : cathodeMat.orrElectronPathway === 'unknown'
                          ? t.research.provenanceInspector.unknownValue
                          : `${cathodeMat.orrElectronPathway}e⁻`,
                  },
                  ...(loadingFactor !== null
                    ? [
                        {
                          label: t.research.provenanceInspector.utilizationFactorLabel,
                          value: `f_load = ${formatFixedLocale(loadingFactor, 3, locale)}`,
                        },
                      ]
                    : []),
                  {
                    label: t.research.provenanceInspector.defaultGdlLabel,
                    value: `${t.research.materialLabels.gdls[activeGdl.id]?.name ?? activeGdl.name} — ${t.research.provenanceInspector.gdlMetadataTag}`,
                  },
                ]}
                rows={[
                  {
                    key: 'referenceLoadingMgPerCm2',
                    label: t.research.provenanceInspector.fields.catalystLoading,
                    quantity: cathodeMat.referenceLoadingMgPerCm2,
                  },
                  {
                    key: 'utilizationHalfLoadingMgPerCm2',
                    label: t.research.provenanceInspector.fields.utilizationHalfLoading,
                    quantity: cathodeMat.utilizationHalfLoadingMgPerCm2,
                  },
                  {
                    key: 'ecsaM2PerG',
                    label: t.research.provenanceInspector.fields.ecsa,
                    quantity: cathodeMat.ecsaM2PerG,
                  },
                  {
                    key: 'betSpecificAreaM2PerG',
                    label: t.research.provenanceInspector.fields.betArea,
                    quantity: cathodeMat.betSpecificAreaM2PerG,
                  },
                  {
                    key: 'exchangeCurrentDensityApm2',
                    label: t.research.provenanceInspector.fields.projectedI0,
                    quantity: cathodeMat.exchangeCurrentDensityApm2,
                  },
                  {
                    key: 'transferCoefficientAlpha',
                    label: t.research.provenanceInspector.fields.alphaCathodic,
                    quantity: cathodeMat.transferCoefficientAlpha,
                    extraNote: `${t.research.provenanceInspector.tafelImpliedNotePrefix}: ${formatFixedLocale(cathodeDerivedTafelMv, 1, locale)} ${t.units.mvPerDec}`,
                  },
                  {
                    key: 'areaSpecificResistanceOhmM2',
                    label: t.research.provenanceInspector.fields.projectedAsr,
                    quantity: cathodeMat.areaSpecificResistanceOhmM2,
                  },
                  {
                    key: 'bulkSolidConductivitySPerM',
                    label: t.research.provenanceInspector.fields.bulkConductivity,
                    quantity: cathodeMat.bulkSolidConductivitySPerM,
                  },
                  {
                    key: 'reportedPeakPowerContextMWPerM2',
                    label: t.research.provenanceInspector.fields.contextPeakPower,
                    quantity: cathodeMat.reportedPeakPowerContextMWPerM2,
                  },
                ]}
                footerSource={cathodeMat.reference}
                footerLicense={formatMaterialLicense(cathodeMat.license, cathodeMat.reference)}
              />
            </div>

            {/* Catalogue-first Cathode Assembly Preset */}
            <div className={`select-field ${isL0 ? 'control-disabled' : ''}`}>
              <label htmlFor="select-cathode-preset">{t.parameters.cathodeAssemblyPreset}</label>
              <select
                id="select-cathode-preset"
                data-testid="cathode-preset-select"
                disabled={isL0}
                value={config.cathodeAssemblyPresetId ?? ''}
                onChange={(e) => handleApplyCathodePreset(e.target.value)}
              >
                <option value="">{t.parameters.cathodeCustomPreset}</option>
                {topologyCathodePresets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {t.research.materialLabels.cathodePresets[preset.id]?.name ?? preset.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Gas Diffusion Layer (GDL) Selector + Two-Film O2 Transport Provenance Drawer */}
            <div className="select-field">
              <label htmlFor="select-gdl">{t.parameters.gdlSelector}</label>
              <select
                id="select-gdl"
                data-testid="gdl-select"
                disabled={isL0 || config.topology === 'dual-chamber-hcell'}
                value={activeGdl.id}
                onChange={(e) =>
                  sim.updateLiveConfig({
                    cathodeAssemblyPresetId: null,
                    gdlId: e.target.value,
                  })
                }
              >
                {topologyGdls.map((g) => (
                  <option key={g.id} value={g.id}>
                    {t.research.materialLabels.gdls[g.id]?.name ?? g.name}
                  </option>
                ))}
              </select>
              <small className="catalog-note">
                {config.topology === 'dual-chamber-hcell'
                  ? t.parameters.gdlSubmergedNote
                  : `${t.research.materialLabels.gdls[activeGdl.id]?.description ?? activeGdl.notes} — j_lim,O2 = ${formatLocaleNumber(o2Transport.jLimO2Apm2, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t.units.amperesPerM2}`}
              </small>
              {activeGdlSat >= 0.7 && config.topology === 'air-cathode-mfc' && !isL0 && (
                <div className="inline-warn">{t.warnings.gdlFloodingRisk}</div>
              )}
              <ProvenanceDrawer
                testId="provenance-drawer-gdl"
                t={t}
                locale={locale}
                badgeText={
                  config.topology === 'air-cathode-mfc'
                    ? `${activeGdl.ptfeDiffusionLayers} DL`
                    : t.parameters.gdlSubmergedBadge
                }
                metaItems={[
                  {
                    label: t.research.provenanceInspector.gdlArchitectureLabel,
                    value: t.research.materialLabels.gdlArchitectures[activeGdl.architecture],
                  },
                  {
                    label: t.research.provenanceInspector.gdlLayersLabel,
                    value: String(activeGdl.ptfeDiffusionLayers),
                  },
                  {
                    label: t.research.provenanceInspector.gdlDerivedJLimLabel,
                    value: `${formatFixedLocale(o2Transport.jLimO2Apm2, 2, locale)} ${t.units.amperesPerM2}`,
                  },
                  {
                    label: t.research.provenanceInspector.gdlDerivedKCrossLabel,
                    value: `${formatExponentialLocale(o2Transport.kCrossoverMPerS, 2, locale)} m/s`,
                  },
                ]}
                rows={[
                  {
                    key: 'thicknessM',
                    label: t.research.provenanceInspector.fields.gdlThickness,
                    quantity: activeGdl.thicknessM,
                  },
                  {
                    key: 'porosity',
                    label: t.research.provenanceInspector.fields.porosity,
                    quantity: activeGdl.porosity,
                  },
                  {
                    key: 'tortuosity',
                    label: t.research.provenanceInspector.fields.gdlTortuosity,
                    quantity: activeGdl.tortuosity,
                  },
                  {
                    key: 'defaultWaterSaturation',
                    label: t.research.provenanceInspector.fields.gdlSaturation,
                    quantity: activeGdl.defaultWaterSaturation,
                  },
                  {
                    key: 'catalystLiquidFilmM',
                    label: t.research.provenanceInspector.fields.gdlLiquidFilm,
                    quantity: activeGdl.catalystLiquidFilmM,
                  },
                  {
                    key: 'measuredOxygenTransferCoeffMPerS',
                    label: t.research.provenanceInspector.fields.gdlTransferCoeff,
                    quantity: activeGdl.measuredOxygenTransferCoeffMPerS,
                  },
                  {
                    key: 'contactAsrOhmM2',
                    label: t.research.provenanceInspector.fields.gdlContactAsr,
                    quantity: activeGdl.contactAsrOhmM2,
                  },
                ]}
                footerSource={activeGdl.reference}
                footerLicense={activeGdl.license}
              />
            </div>

            {/* Air-side O2 & Humidity boundary conditions (Air-Cathode) */}
            {config.topology === 'air-cathode-mfc' && (
              <div className="air-boundary-group">
                <div className={`slider-field ${isL0 ? 'control-disabled' : ''}`}>
                  <div className="slider-header">
                    <span>{t.parameters.airSideOxygen}</span>
                    <div className="header-right-inline">
                      <strong>
                        {formatFixedLocale(config.airSideOxygenMoleFraction * 100, 1, locale)}{' '}
                        {t.units.percent}
                      </strong>
                      <button
                        type="button"
                        className="btn-snap"
                        disabled={isL0}
                        onClick={() => sim.updateLiveConfig({ airSideOxygenMoleFraction: 0.2095 })}
                      >
                        {t.parameters.airSideOxygenAmbientSnap}
                      </button>
                    </div>
                  </div>
                  <input
                    type="range"
                    aria-label={t.parameters.airSideOxygen}
                    data-testid="air-o2-slider"
                    min={0.05}
                    max={1.0}
                    step={0.01}
                    disabled={isL0}
                    value={config.airSideOxygenMoleFraction}
                    onChange={(e) =>
                      sim.updateLiveConfig({ airSideOxygenMoleFraction: Number(e.target.value) })
                    }
                  />
                </div>

                <label className={`slider-field ${isL0 ? 'control-disabled' : ''}`}>
                  <div className="slider-header">
                    <span>{t.parameters.airSideHumidity}</span>
                    <strong>
                      {(config.airSideRelativeHumidity * 100).toFixed(0)} {t.units.percent}
                    </strong>
                  </div>
                  <input
                    type="range"
                    aria-label={t.parameters.airSideHumidity}
                    data-testid="air-rh-slider"
                    min={0}
                    max={1}
                    step={0.05}
                    disabled={isL0}
                    value={config.airSideRelativeHumidity}
                    onChange={(e) =>
                      sim.updateLiveConfig({ airSideRelativeHumidity: Number(e.target.value) })
                    }
                  />
                </label>
              </div>
            )}

            {/* Collapsible Advanced Cathode Research Overrides (experiment-local, never mutates catalog) */}
            <details
              className={`provenance-drawer overrides-drawer ${isL0 ? 'control-disabled' : ''}`}
              data-testid="cathode-overrides-drawer"
            >
              <summary className="provenance-summary">
                <span className="provenance-summary-title">
                  {t.parameters.cathodeResearchOverrides}
                </span>
                <span className="provenance-summary-badges">
                  <span
                    className={`prov-chip ${activeOverrideCount > 0 ? 'prov-chip-override-active' : ''}`}
                  >
                    {activeOverrideCount > 0
                      ? `${activeOverrideCount} ${t.parameters.overridesActiveBadge}`
                      : t.parameters.overridesNoneBadge}
                  </span>
                </span>
              </summary>
              <div className="provenance-body">
                <div className="overrides-toolbar">
                  <small className="catalog-note">{t.parameters.overridesDisclaimer}</small>
                  <button
                    type="button"
                    className="btn-snap"
                    data-testid="reset-overrides-btn"
                    disabled={isL0 || activeOverrideCount === 0}
                    onClick={handleResetAllOverrides}
                  >
                    {t.parameters.overridesResetAll}
                  </button>
                </div>

                {/* Override 1: Cathodic transfer coeff alpha_c */}
                <div className="override-row">
                  <div className="override-row-head">
                    <span className="prov-prop-name">{t.parameters.overrideAlphaC}</span>
                    <div className="header-right-inline">
                      {resolvedOverrides.cathodeTransferCoefficientAlpha !== undefined && (
                        <>
                          <span className="prov-status-badge prov-status-fitted">
                            {t.parameters.overrideUserBadge}
                          </span>
                          <button
                            type="button"
                            className="btn-snap"
                            disabled={isL0}
                            onClick={() => handleResetOverride('cathode.transferCoefficientAlpha')}
                          >
                            {t.parameters.overridesResetOne}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="slider-header">
                    <span className="muted">
                      {t.parameters.overrideCatalogRefPrefix}:{' '}
                      {formatFixedLocale(catalogAlphaC, 2, locale)} [
                      {formatFixedLocale(0.15, 2, locale)}–{formatFixedLocale(0.85, 2, locale)}]
                    </span>
                    <strong>
                      {formatFixedLocale(activeAlphaC, 2, locale)} (
                      {formatFixedLocale(cathodeDerivedTafelMv, 1, locale)} {t.units.mvPerDec})
                    </strong>
                  </div>
                  <input
                    type="range"
                    aria-label={t.parameters.overrideAlphaC}
                    data-testid="override-alpha-c-slider"
                    min={0.15}
                    max={0.85}
                    step={0.01}
                    disabled={isL0}
                    value={activeAlphaC}
                    onChange={(e) =>
                      handleSetOverride('cathode.transferCoefficientAlpha', Number(e.target.value))
                    }
                  />
                </div>

                {/* Override 2 & 3: GDL Porosity & Water Saturation (Air-Cathode only) */}
                {config.topology === 'air-cathode-mfc' && (
                  <>
                    <div className="override-row">
                      <div className="override-row-head">
                        <span className="prov-prop-name">{t.parameters.overrideGdlPorosity}</span>
                        <div className="header-right-inline">
                          {resolvedOverrides.gdlPorosity !== undefined && (
                            <>
                              <span className="prov-status-badge prov-status-fitted">
                                {t.parameters.overrideUserBadge}
                              </span>
                              <button
                                type="button"
                                className="btn-snap"
                                disabled={isL0}
                                onClick={() => handleResetOverride('gdl.porosity')}
                              >
                                {t.parameters.overridesResetOne}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="slider-header">
                        <span className="muted">
                          {t.parameters.overrideCatalogRefPrefix}:{' '}
                          {formatFixedLocale(catalogGdlPorosity, 2, locale)} [
                          {formatFixedLocale(0.1, 2, locale)}–{formatFixedLocale(0.95, 2, locale)}]
                        </span>
                        <strong>{formatFixedLocale(activeGdlPorosity, 2, locale)} [-]</strong>
                      </div>
                      <input
                        type="range"
                        aria-label={t.parameters.overrideGdlPorosity}
                        data-testid="override-gdl-porosity-slider"
                        min={0.1}
                        max={0.95}
                        step={0.02}
                        disabled={isL0}
                        value={activeGdlPorosity}
                        onChange={(e) =>
                          handleSetOverride('gdl.porosity', Number(e.target.value))
                        }
                      />
                    </div>

                    <div className="override-row">
                      <div className="override-row-head">
                        <span className="prov-prop-name">{t.parameters.overrideGdlSaturation}</span>
                        <div className="header-right-inline">
                          <button
                            type="button"
                            className="btn-snap"
                            data-testid="override-flood-btn"
                            disabled={isL0}
                            onClick={() => handleSetOverride('gdl.waterSaturation', 0.85)}
                          >
                            {t.parameters.overrideFloodPreset}
                          </button>
                          {resolvedOverrides.gdlWaterSaturation !== undefined && (
                            <>
                              <span className="prov-status-badge prov-status-fitted">
                                {t.parameters.overrideUserBadge}
                              </span>
                              <button
                                type="button"
                                className="btn-snap"
                                disabled={isL0}
                                onClick={() => handleResetOverride('gdl.waterSaturation')}
                              >
                                {t.parameters.overridesResetOne}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="slider-header">
                        <span className="muted">
                          {t.parameters.overrideCatalogRefPrefix}:{' '}
                          {formatFixedLocale(catalogGdlSat, 2, locale)} [
                          {formatFixedLocale(0, 2, locale)}–{formatFixedLocale(0.95, 2, locale)}]
                        </span>
                        <strong>
                          {formatFixedLocale(activeGdlSat, 2, locale)} (j<sub>lim</sub>=
                          {formatFixedLocale(o2Transport.jLimO2Apm2, 2, locale)}{' '}
                          {t.units.amperesPerM2})
                        </strong>
                      </div>
                      <input
                        type="range"
                        aria-label={t.parameters.overrideGdlSaturation}
                        data-testid="override-gdl-saturation-slider"
                        min={0}
                        max={0.95}
                        step={0.05}
                        disabled={isL0}
                        value={activeGdlSat}
                        onChange={(e) =>
                          handleSetOverride('gdl.waterSaturation', Number(e.target.value))
                        }
                      />
                    </div>
                  </>
                )}

                {/* Override 4: Cathode & collector contact resistance */}
                <div className="override-row">
                  <div className="override-row-head">
                    <span className="prov-prop-name">{t.parameters.overrideCathodeContactR}</span>
                    <div className="header-right-inline">
                      {resolvedOverrides.cathodeContactResistanceOhm !== undefined && (
                        <>
                          <span className="prov-status-badge prov-status-fitted">
                            {t.parameters.overrideUserBadge}
                          </span>
                          <button
                            type="button"
                            className="btn-snap"
                            disabled={isL0}
                            onClick={() => handleResetOverride('cathode.contactResistanceOhm')}
                          >
                            {t.parameters.overridesResetOne}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="slider-header">
                    <span className="muted">
                      {t.parameters.overrideCatalogRefPrefix}: {catalogContactR} {t.units.ohms} [
                      {contactRRange[0]}–{contactRRange[1]} {t.units.ohms}]
                    </span>
                    <strong>
                      {formatFixedLocale(activeContactR, 0, locale)} {t.units.ohms}
                    </strong>
                  </div>
                  <input
                    type="range"
                    aria-label={t.parameters.overrideCathodeContactR}
                    data-testid="override-contact-r-slider"
                    min={contactRRange[0]}
                    max={contactRRange[1]}
                    step={1}
                    disabled={isL0}
                    value={activeContactR}
                    onChange={(e) =>
                      handleSetOverride('cathode.contactResistanceOhm', Number(e.target.value))
                    }
                  />
                </div>
              </div>
            </details>
              </>
            )}
          </section>

          {/* Biology catalog (Messai-io/MESS-Microbes MIT) */}
          <section className={`card ${isL0 ? 'control-disabled' : ''}`} data-testid="setup-card-biology">
            <div className="setup-card-header">
              <h3>{t.research.sections.biology}</h3>
              <button
                type="button"
                className="btn-small setup-section-toggle"
                data-testid="setup-section-toggle-biology"
                aria-expanded={openSetupGroups.biology}
                onClick={() => toggleSetupGroup('biology')}
              >
                {openSetupGroups.biology ? mc.setupGroups.hideSection : mc.setupGroups.showSection}{' '}
                {openSetupGroups.biology ? '▴' : '▾'}
              </button>
            </div>
            {!openSetupGroups.biology && (
              <div className="setup-card-summary" data-testid="setup-section-summary-biology">
                {microbe.scientificName} · {t.parameters.substrates[config.substrateType]}
              </div>
            )}
            {openSetupGroups.biology && (
              <>
            <div className="select-field">
              <label htmlFor="select-microbe-species">{t.parameters.microbeSpecies}</label>
              <select
                id="select-microbe-species"
                disabled={isL0}
                value={config.microbeId}
                onChange={(e) => sim.updateLiveConfig({ microbeId: e.target.value })}
              >
                {MICROBE_CATALOG.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.scientificName} (
                    {t.parameters.electrogenStrengths[
                      m.electrogenStrength as keyof typeof t.parameters.electrogenStrengths
                    ] ?? m.electrogenStrength}
                    )
                  </option>
                ))}
              </select>
              <div className="microbe-traits-row" data-testid="microbe-traits-row">
                <span className="prov-chip">
                  {t.parameters.cultureTypeLabel}:{' '}
                  {t.research.provenanceInspector.inoculumTypes[microbe.inoculumType]}
                </span>
                <span className="prov-chip">
                  {t.parameters.oxygenToleranceLabel}:{' '}
                  {t.parameters.oxygenTolerances[microbe.oxygenTolerance]}
                </span>
              </div>

              <div className="substrate-field">
                <span className="field-sub-label">{t.parameters.substrateType}</span>
                <div
                  className="segmented substrate-grid"
                  role="group"
                  aria-label={t.parameters.substrateType}
                  data-testid="substrate-selector"
                >
                  {SUBSTRATE_TYPES.map((sub) => (
                    <button
                      key={sub}
                      type="button"
                      disabled={isL0}
                      data-substrate={sub}
                      className={config.substrateType === sub ? 'active' : ''}
                      aria-pressed={config.substrateType === sub}
                      onClick={() => sim.updateLiveConfig({ substrateType: sub })}
                    >
                      {t.parameters.substrates[sub]}
                    </button>
                  ))}
                </div>
                {(() => {
                  const subCompat = microbe.substrateCompatibility[config.substrateType] ?? 0;
                  const compatPct = Math.round(subCompat * 100);
                  const compatTier =
                    subCompat <= 0.05 ? 'incompatible' : subCompat < 0.45 ? 'low' : 'ok';
                  const compatLabel =
                    compatTier === 'incompatible'
                      ? t.parameters.substrateIncompatibleShort
                      : compatTier === 'low'
                        ? t.parameters.substrateLowCompatShort
                        : t.parameters.substrateCompatibleShort;
                  return (
                    <>
                      <div
                        className="substrate-compat-row"
                        data-testid="substrate-compatibility-readout"
                      >
                        <span className="corpus-hint-text">
                          {t.parameters.substrateCompatibilityLabel}:{' '}
                          <strong>{compatPct}%</strong>
                        </span>
                        <span className={`compat-pill compat-pill-${compatTier}`}>
                          {compatLabel}
                        </span>
                      </div>
                      {!isL0 && compatTier === 'incompatible' && (
                        <div
                          className="inline-warn"
                          role="alert"
                          data-testid="substrate-incompatibility-warning"
                        >
                          {t.warnings.substrateMicrobeIncompatible}
                        </div>
                      )}
                      {!isL0 && compatTier === 'low' && (
                        <div
                          className="inline-warn"
                          role="note"
                          data-testid="substrate-low-compat-warning"
                        >
                          {t.warnings.substrateMicrobeLowCompatibility}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>

              <small className="catalog-note">
                {t.parameters.mechanismLabel}: {eetMechanismLabel} · {t.parameters.temperatureLabel}:{' '}
                {formatMicrobeNumber(microbe.tempMinC, locale)}–
                {formatMicrobeNumber(microbe.tempMaxC, locale)} °C ({t.parameters.optimumLabel}:{' '}
                {formatMicrobeNumber(microbe.tempOptC, locale)} °C) · {t.parameters.phLabel}:{' '}
                {formatMicrobeNumber(microbe.phMin, locale)}–
                {formatMicrobeNumber(microbe.phMax, locale)} ({t.parameters.optimumLabel}:{' '}
                {formatMicrobeNumber(microbe.phOpt, locale)})
              </small>
              <ProvenanceDrawer
                testId="provenance-drawer-microbe"
                t={t}
                locale={locale}
                badgeText={t.research.provenanceInspector.inoculumTypes[microbe.inoculumType]}
                metaItems={[
                  {
                    label: t.research.provenanceInspector.inoculumTypeLabel,
                    value: t.research.provenanceInspector.inoculumTypes[microbe.inoculumType],
                  },
                  {
                    label: t.research.provenanceInspector.oxygenToleranceLabel,
                    value: t.parameters.oxygenTolerances[microbe.oxygenTolerance],
                  },
                  {
                    label: t.research.provenanceInspector.strainLabel,
                    value:
                      microbe.strainIdentifier ??
                      t.research.provenanceInspector.speciesLevelOnly,
                  },
                ]}
                rows={[
                  {
                    key: 'substrateCompatibility',
                    label: `${t.research.provenanceInspector.fields.substrateCompat} (${t.parameters.substrates[config.substrateType]})`,
                    quantity: microbe.substrateCompatibilityProvenance[config.substrateType],
                  },
                  {
                    key: 'temperatureWindowC',
                    label: t.research.provenanceInspector.fields.tempWindow,
                    quantity: microbe.temperatureWindowC,
                  },
                  {
                    key: 'phWindow',
                    label: t.research.provenanceInspector.fields.phWindow,
                    quantity: microbe.phWindow,
                  },
                  {
                    key: 'midpointPotentialSheV',
                    label: t.research.provenanceInspector.fields.midpointPotential,
                    quantity: microbe.midpointPotentialSheV,
                  },
                  {
                    key: 'attachmentVelocityMPerS',
                    label: t.research.provenanceInspector.fields.attachmentVelocity,
                    quantity: microbe.attachmentVelocityMPerS,
                  },
                  {
                    key: 'detachmentCoeffPerM2S',
                    label: t.research.provenanceInspector.fields.detachmentCoeff,
                    quantity: microbe.detachmentCoeffPerM2S,
                  },
                  {
                    key: 'acclimationLagS',
                    label: t.research.provenanceInspector.fields.acclimationLag,
                    quantity: microbe.acclimationLagS,
                  },
                  {
                    key: 'competingNonEetRatePerS',
                    label: t.research.provenanceInspector.fields.competingNonEet,
                    quantity: microbe.competingNonEetRatePerS,
                  },
                  {
                    key: 'aerobicHeterotrophFraction',
                    label: t.research.provenanceInspector.fields.aerobicFraction,
                    quantity: microbe.aerobicHeterotrophFraction,
                  },
                  {
                    key: 'oxygenInhibitionKiMolPerM3',
                    label: t.research.provenanceInspector.fields.oxygenInhibitionKi,
                    quantity: microbe.oxygenInhibitionKiMolPerM3,
                  },
                  {
                    key: 'activityMultiplier',
                    label: t.research.provenanceInspector.fields.l1UptakeFactor,
                    quantity: microbe.activityMultiplier,
                  },
                  {
                    key: 'maxSpecificGrowthRatePerS',
                    label: t.research.provenanceInspector.fields.muMax,
                    quantity: microbe.maxSpecificGrowthRatePerS,
                  },
                  {
                    key: 'halfSaturationCodKgPerM3',
                    label: t.research.provenanceInspector.fields.halfSatKs,
                    quantity: microbe.halfSaturationCodKgPerM3,
                  },
                ]}
                footerSource={microbe.reference}
                footerLicense={microbe.license}
              />
            </div>
              </>
            )}
          </section>

          {/* Reactor chamber + Electrodes Geometry Designer (Issues #64 Part A, #63, #33) */}
          <GeometrySection
            config={config}
            snapshot={snapshot}
            isOpen={openSetupGroups.geometry}
            onToggleOpen={() => toggleSetupGroup('geometry')}
            isL0={isL0}
            isL2={isL2}
            isHCell={isHCell}
            isLiveUpdating={sim.isLiveUpdating}
            anodeAreaM2={anodeAreaM2}
            cathodeAreaM2={cathodeAreaM2}
            anodeThicknessDomain={anodeThicknessDomain}
            porousProps={porousProps}
            resolvedOverrides={resolvedOverrides}
            anodeOverrideCount={anodeOverrideCount}
            onUpdateConfig={(patch) => sim.updateLiveConfig(patch)}
            onSetOverride={handleSetOverride}
            onResetOverride={handleResetOverride}
            onHighlightDimension={onHighlightDimension}
            t={t}
            locale={locale}
          />
        </>
      )}

      {activeTab === 'analyze' && (
        <>
          <L2AnodeOverpotentialCard
            snapshot={snapshot}
            config={config}
            t={t}
            locale={locale}
          />
          <Suspense
            fallback={
              <div className="research-tab-loading" role="status">
                {t.research.loadingTabLabel}
              </div>
            }
          >
            <LazyResearchAnalyzeTab
              sim={sim}
              t={t}
              locale={locale}
              refScale={refScale}
              onRefScaleChange={setRefScale}
              compareAxis={compareAxis}
              compareMaterialId={compareMaterialId}
              customAnodes={activeCustomRevisions}
              customCathodes={activeCustomCathodeRevisions}
              activeMatchedCompare={activeMatchedCompare}
              matchedCompareLoading={matchedCompareLoading}
              matchedCompareError={matchedCompareError}
              onCompareAxisChange={handleCompareAxisChange}
              onCompareMaterialChange={handleCompareMaterialChange}
              onScrollToExperiment={onScrollToExperiment}
            />
          </Suspense>
        </>
      )}

      {activeTab === 'validate' && (
        <Suspense
          fallback={
            <div className="research-tab-loading" role="status">
              {t.research.loadingTabLabel}
            </div>
          }
        >
          <LazyValidationCalibrationTab
            sim={sim}
            t={t}
            locale={locale}
            session={validationSession}
            onSessionChange={setValidationSession}
          />
        </Suspense>
      )}

      {activeTab === 'runs' && (
        <Suspense
          fallback={
            <div className="research-tab-loading" role="status">
              {t.research.loadingTabLabel}
            </div>
          }
        >
          <LazySweepsCompareTab
            liveConfig={config}
            isLiveUpdating={sim.isLiveUpdating}
            saveDisabled={!sim.canSaveReference}
            customAnodeProfiles={activeCustomRevisions}
            customCathodeProfiles={activeCustomCathodeRevisions}
            runs={runs}
            slotAId={slotAId}
            slotBId={slotBId}
            onSaveCurrent={onSaveCurrentRun}
            onQuickPairCompare={onQuickPairCompare}
            onAssignA={onAssignA}
            onAssignB={onAssignB}
            onLoadRun={onLoadRun}
            onDeleteRun={onDeleteRun}
            t={t}
            locale={locale}
          />
        </Suspense>
      )}
    </div>
  );
}
