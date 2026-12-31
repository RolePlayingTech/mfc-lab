import { useMemo, useRef, useState } from 'react';
import {
  cloneCustomAnodeProfile,
  CUSTOM_ANODE_SOLVER_PARAM_DOMAINS,
  CUSTOM_ANODE_SOLVER_PARAM_KEYS,
  type CustomAnodeLibraryStore,
  type CustomAnodeProfileDraft,
  type CustomAnodeProfileRevision,
  type CustomAnodeQuantity,
  type CustomAnodeSolverParamKey,
  type CustomAnodeStructureClass,
  type CustomAnodeThicknessBasis,
  type CustomAnodeThicknessMode,
  type CustomParameterStatus,
  createBlankCustomAnodeDraft,
  createCustomAnodeProfile,
  createCustomAnodeRevision,
  exportCustomAnodesCsv,
  exportCustomAnodesJson,
  getAllCustomAnodeRevisionsForExport,
  getLatestCustomAnodeRevisions,
  ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES,
  importCustomAnodesCsv,
  importCustomAnodesJson,
  isCustomAnodeId,
  makeCustomQuantity,
  makeCustomUnknownQuantity,
  setCustomAnodeArchivedInStore,
  upsertCustomAnodeRevisionInStore,
  VALID_CUSTOM_PARAMETER_STATUSES,
  VALID_CUSTOM_STRUCTURE_CLASSES,
  VALID_CUSTOM_THICKNESS_BASES,
  validateCustomAnodeProfile,
} from '../../data/catalogs/customMaterials.ts';
import {
  isCustomLibrarySessionOnly,
  type CustomLibraryKind,
  type CustomLibraryPersistenceState,
  type CustomLibraryPersistResult,
} from '../../data/catalogs/customPersistence.ts';
import {
  ANODE_MATERIALS,
  createCustomAnodeDraftFromBuiltIn,
  resolveAnodeMaterial,
  validateCustomAnodeResolverContract,
} from '../../data/catalogs/materials.ts';
import {
  formatCompactLocaleNumber,
  formatFixedLocale,
  formatSignedLocale,
} from '../../i18n/format.ts';
import {
  formatCustomMaterialDisplayName,
  formatCustomRevisionMetadata,
} from './customMaterialDisplay.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import { computeMatchedMaterialComparison } from '../../simulation/analytics.ts';
import { serializeSimulationJson } from '../../simulation/serialization.ts';
import type {
  MatchedMaterialCompareResult,
  SimulationConfig,
} from '../../simulation/types.ts';
import {
  exportCustomMaterialCompareSvg,
  formatCustomMaterialCompareCsv,
} from '../shared/exportUtils.ts';
import { CUSTOM_MATERIALS_I18N, type CustomMaterialsDictionary } from './customMaterialsI18n.ts';
import { CustomPersistenceBanner } from './CustomPersistenceBanner.tsx';
import { downloadBlobSafe, MAX_IMPORT_FILE_BYTES } from './researchI18n.ts';

interface CustomMaterialsPanelProps {
  library: CustomAnodeLibraryStore;
  onUpdateLibrary: (nextStore: CustomAnodeLibraryStore) => CustomLibraryPersistResult | void;
  persistenceState?: CustomLibraryPersistenceState;
  onRetryPersist?: (library: CustomLibraryKind) => CustomLibraryPersistResult;
  onExportRecovery?: (library: CustomLibraryKind) => void;
  /** Suppresses the embedded CustomPersistenceBanner when parent already renders one above. */
  suppressEmbeddedPersistenceBanner?: boolean;
  config: SimulationConfig;
  onActivateCustomAnode: (revision: CustomAnodeProfileRevision) => void;
  onSwitchToAirCathode?: () => void;
  t: TranslationDictionary;
  locale: Locale;
}

function revisionToDraft(rev: CustomAnodeProfileRevision): CustomAnodeProfileDraft {
  const c = cloneCustomAnodeProfile(rev);
  return {
    name: c.name,
    sampleCode: c.sampleCode ?? '',
    structureClass: c.structureClass,
    color: c.color,
    isIllustrativeTemplate: Boolean(c.isIllustrativeTemplate),
    fallbackReferenceAnodeId: c.fallbackReferenceAnodeId,
    solverParameters: c.solverParameters,
    characterization: c.characterization,
  };
}

function formatParamValueForInput(
  key: CustomAnodeSolverParamKey,
  qty: CustomAnodeQuantity
): string {
  if (qty.status === 'unknown' || qty.value === null || !Number.isFinite(qty.value)) {
    return '';
  }
  if (key === 'referenceThicknessM') {
    return String(Number((qty.value * 1000).toPrecision(5)));
  }
  return String(qty.value);
}

export interface EditorCandidateInputs {
  readonly draft: CustomAnodeProfileDraft;
  readonly editingBaseRev: CustomAnodeProfileRevision | null;
  readonly paramTextMap: Record<string, string>;
  readonly thickMinText: string;
  readonly thickMaxText: string;
  readonly betText: string;
  readonly betStatus?: CustomParameterStatus;
  readonly pyroTempText: string;
  readonly ramanText: string;
  readonly contactAngleText: string;
  readonly bulkDensityText: string;
  readonly dict: CustomMaterialsDictionary;
}

export function buildCandidateRevisionFromInputs(inputs: EditorCandidateInputs): {
  revision: CustomAnodeProfileRevision;
  errors: readonly string[];
} {
  const {
    draft,
    editingBaseRev,
    paramTextMap,
    thickMinText,
    thickMaxText,
    betText,
    betStatus,
    pyroTempText,
    ramanText,
    contactAngleText,
    bulkDensityText,
    dict,
  } = inputs;
  const parseErrors: string[] = [];
  const nextSp = { ...draft.solverParameters };

  for (const key of CUSTOM_ANODE_SOLVER_PARAM_KEYS) {
    const dom = CUSTOM_ANODE_SOLVER_PARAM_DOMAINS[key];
    const currentQty = draft.solverParameters[key];
    const rawTxt = (paramTextMap[key] ?? '').trim();

    if (currentQty.status === 'unknown') {
      nextSp[key] = makeCustomUnknownQuantity(
        dom.unit,
        key === 'referenceThicknessM' ? draft.solverParameters.thicknessBasis : dom.basis,
        currentQty.note
      ) as never;
    } else {
      const parsed = Number(rawTxt.replace(',', '.'));
      if (rawTxt.length === 0 || !Number.isFinite(parsed)) {
        parseErrors.push(`${dict.solverParams[key].label}: ${dict.invalidNumberError}`);
      } else {
        const siVal = key === 'referenceThicknessM' ? parsed * 1e-3 : parsed;
        nextSp[key] = makeCustomQuantity({
          value: siVal,
          unit: dom.unit,
          status: currentQty.status,
          basis: key === 'referenceThicknessM' ? draft.solverParameters.thicknessBasis : dom.basis,
          source: currentQty.source.trim() || 'Local laboratory entry',
          ...(currentQty.method ? { method: currentQty.method } : {}),
          ...(currentQty.conditions ? { conditions: currentQty.conditions } : {}),
          ...(currentQty.uncertainty !== undefined ? { uncertainty: currentQty.uncertainty } : {}),
          ...(currentQty.range ? { range: currentQty.range } : {}),
          ...(currentQty.note ? { note: currentQty.note } : {}),
        }) as never;
      }
    }
  }

  let adjustableThicknessRangeM: readonly [number, number] | null = null;
  if (draft.solverParameters.thicknessMode === 'adjustable') {
    const loMm = Number(thickMinText.trim().replace(',', '.'));
    const hiMm = Number(thickMaxText.trim().replace(',', '.'));
    if (!Number.isFinite(loMm) || !Number.isFinite(hiMm) || loMm >= hiMm) {
      parseErrors.push(dict.invalidThicknessRangeError);
    } else {
      adjustableThicknessRangeM = [loMm * 1e-3, hiMm * 1e-3];
    }
  }
  nextSp.adjustableThicknessRangeM = adjustableThicknessRangeM;

  const parseOptNum = (txt: string, label: string): number | null => {
    const s = txt.trim();
    if (s.length === 0) return null;
    const n = Number(s.replace(',', '.'));
    if (!Number.isFinite(n)) {
      parseErrors.push(`${label}: ${dict.invalidCharNumberError} "${s}"`);
      return null;
    }
    return n;
  };

  const existingBet = draft.characterization.betSpecificAreaM2PerG;
  const resolvedBetStatus: CustomParameterStatus =
    betStatus ?? existingBet?.status ?? 'unknown';
  const trimmedBet = betText.trim();
  let nextBet: CustomAnodeQuantity<'m²/g'>;

  if (resolvedBetStatus === 'unknown') {
    if (trimmedBet.length > 0) {
      parseErrors.push(`${dict.betAreaLabel}: ${dict.invalidNumberError}`);
    }
    nextBet = makeCustomUnknownQuantity('m²/g', 'BET_N2', existingBet?.note);
  } else if (trimmedBet.length === 0) {
    parseErrors.push(`${dict.betAreaLabel}: ${dict.invalidNumberError}`);
    nextBet = makeCustomUnknownQuantity('m²/g', 'BET_N2', existingBet?.note);
  } else {
    const betVal = parseOptNum(trimmedBet, dict.betAreaLabel);
    if (betVal === null) {
      nextBet = makeCustomUnknownQuantity('m²/g', 'BET_N2', existingBet?.note);
    } else {
      // Preserve existing BET provenance status, source, method, conditions, uncertainty, range, and note (#50)
      // — NEVER forcibly reset non-unknown BET status to 'measured'!
      nextBet = makeCustomQuantity({
        value: betVal,
        unit: 'm²/g',
        status: resolvedBetStatus,
        basis: 'BET_N2',
        source:
          existingBet?.source?.trim() ||
          draft.characterization.sourceCitationOrLink?.trim() ||
          'Local characterization metadata',
        ...(existingBet?.method ? { method: existingBet.method } : {}),
        ...(existingBet?.conditions ? { conditions: existingBet.conditions } : {}),
        ...(existingBet?.uncertainty !== undefined ? { uncertainty: existingBet.uncertainty } : {}),
        ...(existingBet?.range ? { range: existingBet.range } : {}),
        note: existingBet?.note || 'Info-only N₂ BET; NEVER coupled into solver.',
      });
    }
  }

  const nextChar = {
    ...draft.characterization,
    pyrolysisTempC: parseOptNum(pyroTempText, dict.pyrolysisTempLabel),
    ramanIdIgRatio: parseOptNum(ramanText, dict.ramanLabel),
    wettabilityContactAngleDeg: parseOptNum(contactAngleText, dict.contactAngleLabel),
    bulkDensityKgPerM3: parseOptNum(bulkDensityText, dict.bulkDensityLabel),
    betSpecificAreaM2PerG: nextBet,
  };

  const finalizedDraft: CustomAnodeProfileDraft = {
    ...draft,
    name: draft.name.trim(),
    solverParameters: nextSp,
    characterization: nextChar,
  };

  const candidateRev = editingBaseRev
    ? createCustomAnodeRevision(editingBaseRev, finalizedDraft)
    : createCustomAnodeProfile(finalizedDraft);

  return { revision: candidateRev, errors: parseErrors };
}

export function CustomMaterialsPanel({
  library,
  onUpdateLibrary,
  persistenceState,
  onRetryPersist,
  onExportRecovery,
  suppressEmbeddedPersistenceBanner = false,
  config,
  onActivateCustomAnode,
  onSwitchToAirCathode,
  t,
  locale,
}: CustomMaterialsPanelProps) {
  const dict = CUSTOM_MATERIALS_I18N[locale];
  const isL0 = config.fidelity === 'L0';
  const isHCell = config.topology === 'dual-chamber-hcell';

  const [showArchived, setShowArchived] = useState(false);
  const [duplicateBuiltInId, setDuplicateBuiltInId] = useState<string>('carbon-felt');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES[0].id
  );

  // Editor state (null when closed)
  const [editingBaseRev, setEditingBaseRev] = useState<CustomAnodeProfileRevision | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, setDraft] = useState<CustomAnodeProfileDraft>(() =>
    createBlankCustomAnodeDraft()
  );
  const [paramTextMap, setParamTextMap] = useState<Record<string, string>>({});
  const [thickMinText, setThickMinText] = useState('0.5');
  const [thickMaxText, setThickMaxText] = useState('20');
  const [betText, setBetText] = useState('');
  const [betStatus, setBetStatus] = useState<CustomParameterStatus>('unknown');
  const [pyroTempText, setPyroTempText] = useState('');
  const [ramanText, setRamanText] = useState('');
  const [contactAngleText, setContactAngleText] = useState('');
  const [bulkDensityText, setBulkDensityText] = useState('');
  const [editorErrors, setEditorErrors] = useState<readonly string[]>([]);

  // History viewer & inline matched compare
  const [historyProfileId, setHistoryProfileId] = useState<string | null>(null);
  const [compareSourceRev, setCompareSourceRev] = useState<CustomAnodeProfileRevision | null>(null);
  const [compareTargetId, setCompareTargetId] = useState<string>('carbon-felt');
  const compareSvgRef = useRef<SVGSVGElement | null>(null);

  // Import/export feedback
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const [importErrors, setImportErrors] = useState<readonly string[]>([]);
  const [sessionOnlyNotice, setSessionOnlyNotice] = useState<string | null>(null);

  const visibleSessionOnlyNotice =
    sessionOnlyNotice !== null &&
    (persistenceState === undefined || isCustomLibrarySessionOnly(persistenceState, 'anode'))
      ? sessionOnlyNotice
      : null;
  const fileInputRef = useRef<HTMLInputElement>(null);

  const visibleRevisions = useMemo(
    () => getLatestCustomAnodeRevisions(library, { includeArchived: showArchived }),
    [library, showArchived]
  );
  const allLatestRevisions = useMemo(
    () => getLatestCustomAnodeRevisions(library, { includeArchived: true }),
    [library]
  );

  const openEditorWithDraft = (
    nextDraft: CustomAnodeProfileDraft,
    baseRev: CustomAnodeProfileRevision | null
  ) => {
    setEditingBaseRev(baseRev);
    setDraft(nextDraft);
    const nextMap: Record<string, string> = {};
    for (const key of CUSTOM_ANODE_SOLVER_PARAM_KEYS) {
      nextMap[key] = formatParamValueForInput(key, nextDraft.solverParameters[key]);
    }
    setParamTextMap(nextMap);
    const rng = nextDraft.solverParameters.adjustableThicknessRangeM;
    setThickMinText(rng ? String(Number((rng[0] * 1000).toPrecision(4))) : '0.5');
    setThickMaxText(rng ? String(Number((rng[1] * 1000).toPrecision(4))) : '20');
    const bet = nextDraft.characterization.betSpecificAreaM2PerG;
    setBetText(bet && bet.status !== 'unknown' && bet.value !== null ? String(bet.value) : '');
    setBetStatus(bet?.status ?? 'unknown');
    setPyroTempText(
      nextDraft.characterization.pyrolysisTempC !== undefined &&
        nextDraft.characterization.pyrolysisTempC !== null
        ? String(nextDraft.characterization.pyrolysisTempC)
        : ''
    );
    setRamanText(
      nextDraft.characterization.ramanIdIgRatio !== undefined &&
        nextDraft.characterization.ramanIdIgRatio !== null
        ? String(nextDraft.characterization.ramanIdIgRatio)
        : ''
    );
    setContactAngleText(
      nextDraft.characterization.wettabilityContactAngleDeg !== undefined &&
        nextDraft.characterization.wettabilityContactAngleDeg !== null
        ? String(nextDraft.characterization.wettabilityContactAngleDeg)
        : ''
    );
    setBulkDensityText(
      nextDraft.characterization.bulkDensityKgPerM3 !== undefined &&
        nextDraft.characterization.bulkDensityKgPerM3 !== null
        ? String(nextDraft.characterization.bulkDensityKgPerM3)
        : ''
    );
    setEditorErrors([]);
    setEditorOpen(true);
  };

  const handleSaveEditor = (activateAfterSave: boolean) => {
    const { revision, errors: parseErrors } = buildCandidateRevisionFromInputs({
      draft,
      editingBaseRev,
      paramTextMap,
      thickMinText,
      thickMaxText,
      betText,
      betStatus,
      pyroTempText,
      ramanText,
      contactAngleText,
      bulkDensityText,
      dict,
    });
    if (parseErrors.length > 0) {
      setEditorErrors(parseErrors);
      return;
    }

    // Validate structure + canonical resolver contract always; when activating, validate strictly for active fidelity (unknown !== 0!)
    const structCheck = validateCustomAnodeProfile(revision, {
      fidelity: activateAfterSave ? (config.fidelity === 'L0' ? 'L1' : config.fidelity) : 'L0',
      verifyContentHash: true,
    });
    const resolverCheck = validateCustomAnodeResolverContract(revision);
    if (!structCheck.valid || !resolverCheck.valid) {
      setEditorErrors(Array.from(new Set([...structCheck.errors, ...resolverCheck.errors])));
      return;
    }

    let nextStore: CustomAnodeLibraryStore;
    try {
      nextStore = upsertCustomAnodeRevisionInStore(library, revision);
    } catch (err) {
      setEditorErrors([err instanceof Error ? err.message : String(err)]);
      return;
    }
    const result = onUpdateLibrary(nextStore);
    setEditorErrors([]);
    setEditorOpen(false);
    setEditingBaseRev(null);
    if (result && result.ok === true) {
      setImportErrors([]);
      setSessionOnlyNotice(null);
      setImportSuccess(t.parameters.customPersistence.retrySucceededNote);
    } else {
      setImportSuccess(null);
      setImportErrors([]);
      setSessionOnlyNotice(t.parameters.customPersistence.sessionOnlySaveNote);
    }

    if (activateAfterSave) {
      onActivateCustomAnode(revision);
    }
  };

  const handleParamStatusChange = (
    key: CustomAnodeSolverParamKey,
    nextStatus: CustomParameterStatus
  ) => {
    const dom = CUSTOM_ANODE_SOLVER_PARAM_DOMAINS[key];
    setDraft((prev) => {
      const existing = prev.solverParameters[key];
      if (nextStatus === 'unknown') {
        return {
          ...prev,
          solverParameters: {
            ...prev.solverParameters,
            [key]: makeCustomUnknownQuantity(
              dom.unit,
              key === 'referenceThicknessM' ? prev.solverParameters.thicknessBasis : dom.basis
            ),
          },
        };
      }
      return {
        ...prev,
        solverParameters: {
          ...prev.solverParameters,
          [key]: {
            ...existing,
            status: nextStatus,
            source: existing.source || 'Local laboratory entry',
          },
        },
      };
    });
    if (nextStatus === 'unknown') {
      setParamTextMap((prev) => ({ ...prev, [key]: '' }));
    }
  };

  const handleParamSourceChange = (key: CustomAnodeSolverParamKey, nextSource: string) => {
    setDraft((prev) => ({
      ...prev,
      solverParameters: {
        ...prev.solverParameters,
        [key]: {
          ...prev.solverParameters[key],
          source: nextSource,
        },
      },
    }));
  };

  const editorPreviewValidation = useMemo(() => {
    if (!editorOpen) return null;
    const { revision, errors: parseErrors } = buildCandidateRevisionFromInputs({
      draft,
      editingBaseRev,
      paramTextMap,
      thickMinText,
      thickMaxText,
      betText,
      betStatus,
      pyroTempText,
      ramanText,
      contactAngleText,
      bulkDensityText,
      dict,
    });
    const check = validateCustomAnodeProfile(revision, {
      fidelity: config.fidelity === 'L0' ? 'L1' : config.fidelity,
      verifyContentHash: false,
    });
    const resolverCheck = validateCustomAnodeResolverContract(revision);
    const dedupErrors = Array.from(
      new Set([...parseErrors, ...check.errors, ...resolverCheck.errors])
    );
    return {
      errors: dedupErrors,
      inherited: check.inheritedUnknownParams,
      missing: check.missingUnknownParams,
    };
  }, [
    editorOpen,
    draft,
    editingBaseRev,
    paramTextMap,
    thickMinText,
    thickMaxText,
    betText,
    betStatus,
    pyroTempText,
    ramanText,
    contactAngleText,
    bulkDensityText,
    dict,
    config.fidelity,
  ]);

  // Inline Matched Reference Comparison calculation (pure, synchronous, single-resolver)
  const inlineCompare = useMemo<{
    result: MatchedMaterialCompareResult | null;
    error: string | null;
  }>(() => {
    if (!compareSourceRev || isL0) return { result: null, error: null };
    try {
      const targetCustom = isCustomAnodeId(compareTargetId)
        ? allLatestRevisions.find((r) => r.profileId === compareTargetId) ?? null
        : null;
      const res = computeMatchedMaterialComparison(
        config,
        'anode',
        compareTargetId,
        0,
        compareSourceRev.profileId,
        {
          baseCustomProfile: compareSourceRev,
          compareCustomProfile: targetCustom,
        }
      );
      return { result: res, error: null };
    } catch (err) {
      return {
        result: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [compareSourceRev, compareTargetId, config, isL0, allLatestRevisions]);

  const handleExportLibraryJson = () => {
    const allRevs = getAllCustomAnodeRevisionsForExport(library);
    if (allRevs.length === 0) return;
    downloadBlobSafe(
      'mfc-lab-custom-anodes.json',
      exportCustomAnodesJson(allRevs),
      'application/json'
    );
  };

  const handleExportLibraryCsv = () => {
    if (allLatestRevisions.length === 0) return;
    downloadBlobSafe(
      'mfc-lab-custom-anodes.csv',
      exportCustomAnodesCsv(allLatestRevisions),
      'text/csv'
    );
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    setImportSuccess(null);
    setImportErrors([]);
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setImportErrors([t.research.validation.csvTooLargeError]);
      return;
    }
    try {
      const text = await file.text();
      const lowerName = file.name.toLowerCase();
      const isCsv = lowerName.endsWith('.csv') || (!text.trim().startsWith('{') && !text.trim().startsWith('['));
      const res = isCsv
        ? importCustomAnodesCsv(text, library)
        : importCustomAnodesJson(text, library);
      if (!res.ok) {
        setImportErrors(res.errors);
        return;
      }
      let nextStore = library;
      for (const rev of res.imported) {
        nextStore = upsertCustomAnodeRevisionInStore(nextStore, rev);
      }
      const result = onUpdateLibrary(nextStore);
      const skippedPart =
        res.skippedDuplicates > 0
          ? ` (${res.skippedDuplicates} ${dict.importSkippedSuffix})`
          : '';
      if (result && result.ok === true) {
        setSessionOnlyNotice(null);
        setImportSuccess(`${dict.importSuccessPrefix}: ${res.imported.length}${skippedPart}.`);
      } else {
        setImportSuccess(null);
        setImportErrors([]);
        setSessionOnlyNotice(t.parameters.customPersistence.sessionOnlySaveNote);
      }
    } catch {
      setImportErrors([t.warnings.invalidManifest]);
    }
  };

  const historyEntry = historyProfileId ? library.profiles[historyProfileId] ?? null : null;

  return (
    <div className="custom-materials-workbench" data-testid="custom-materials-workbench">
      <div className="custom-mat-header">
        <div>
          <strong className="custom-mat-title">{dict.sectionTitle}</strong>
          <span className="prov-chip" style={{ marginLeft: 6 }}>
            {dict.localOnlyBadge}
          </span>
        </div>
        <label className="custom-mat-archived-toggle">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
          />
          <span>{dict.showArchivedToggle}</span>
        </label>
      </div>

      <p className="catalog-note" style={{ margin: '2px 0 6px' }}>
        {dict.subtitle}
      </p>

      {!suppressEmbeddedPersistenceBanner &&
        persistenceState &&
        onRetryPersist &&
        onExportRecovery && (
          <CustomPersistenceBanner
            persistenceState={persistenceState}
            libraries={['anode']}
            onRetry={onRetryPersist}
            onExportRecovery={onExportRecovery}
            t={t}
          />
        )}

      {visibleSessionOnlyNotice && (
        <div className="inline-warn" role="alert" data-testid="custom-mat-session-only-notice">
          {visibleSessionOnlyNotice}
        </div>
      )}

      {isHCell && (
        <div className="inline-info custom-mat-hcell-banner" data-testid="custom-mat-hcell-banner">
          <span>{dict.hcellContextNote}</span>
          {onSwitchToAirCathode && (
            <button
              type="button"
              className="btn-snap"
              data-testid="custom-mat-switch-air-btn"
              onClick={onSwitchToAirCathode}
            >
              {dict.switchToAirCathodeBtn}
            </button>
          )}
        </div>
      )}

      {/* Creation Toolbar */}
      <div className="custom-mat-create-box">
        <div className="custom-mat-create-row">
          <button
            type="button"
            className="btn-primary custom-mat-action-btn"
            data-testid="custom-mat-new-blank"
            onClick={() => openEditorWithDraft(createBlankCustomAnodeDraft(), null)}
          >
            {dict.createBlankBtn}
          </button>
        </div>

        <div className="custom-mat-inline-picker">
          <select
            aria-label={dict.duplicateBuiltInLabel}
            data-testid="custom-mat-dup-select"
            value={duplicateBuiltInId}
            onChange={(e) => setDuplicateBuiltInId(e.target.value)}
          >
            {ANODE_MATERIALS.map((m) => (
              <option key={m.id} value={m.id}>
                {t.research.materialLabels.anodes[m.id]?.name ?? m.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn-small"
            data-testid="custom-mat-dup-btn"
            onClick={() =>
              openEditorWithDraft(createCustomAnodeDraftFromBuiltIn(duplicateBuiltInId), null)
            }
          >
            {dict.duplicateBuiltInBtn}
          </button>
        </div>

        <div className="custom-mat-inline-picker">
          <select
            aria-label={dict.templatesLabel}
            data-testid="custom-mat-template-select"
            value={selectedTemplateId}
            onChange={(e) => setSelectedTemplateId(e.target.value)}
          >
            {ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {locale === 'pl' ? tpl.labelPl : tpl.labelEn}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn-small"
            data-testid="custom-mat-template-btn"
            onClick={() => {
              const tpl =
                ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES.find((x) => x.id === selectedTemplateId) ??
                ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES[0];
              openEditorWithDraft(tpl.buildDraft(locale), null);
            }}
          >
            {dict.loadTemplateBtn}
          </button>
        </div>
        <small className="catalog-note" style={{ margin: 0 }}>
          {dict.templateDisclaimer}
        </small>
      </div>

      {/* Saved Local Profiles List */}
      <div className="custom-mat-list" data-testid="custom-mat-list">
        {visibleRevisions.length === 0 ? (
          <p className="catalog-note" style={{ margin: '6px 0' }} data-testid="custom-mat-empty">
            {dict.emptyLibraryNote}
          </p>
        ) : (
          visibleRevisions.map((rev) => {
            const isActive =
              config.anodeMaterialId === rev.profileId &&
              config.customAnodeProfile?.revisionId === rev.revisionId;
            const resolved = resolveAnodeMaterial({
              anodeMaterialId: rev.profileId,
              customAnodeProfile: rev,
            });
            const check = validateCustomAnodeProfile(rev, {
              fidelity: config.fidelity === 'L0' ? 'L1' : config.fidelity,
              verifyContentHash: false,
            });
            const histCount = library.profiles[rev.profileId]?.revisions.length ?? 1;

            return (
              <article
                key={rev.profileId}
                className={`custom-mat-card ${isActive ? 'is-active' : ''} ${rev.archived ? 'is-archived' : ''}`}
                data-testid={`custom-mat-card-${rev.profileId}`}
              >
                <div className="custom-mat-card-head">
                  <div className="custom-mat-card-title-row">
                    <span
                      className="custom-mat-swatch"
                      style={{ backgroundColor: rev.color }}
                      aria-hidden="true"
                    />
                    <strong>{formatCustomMaterialDisplayName(rev.name)}</strong>
                  </div>
                  <div className="custom-mat-badges">
                    {rev.isIllustrativeTemplate && (
                      <span className="prov-status-badge prov-status-illustrative">
                        {dict.illustrativeTemplateBadge}
                      </span>
                    )}
                    {rev.archived && (
                      <span className="prov-status-badge prov-status-unknown">
                        {dict.archivedBadge}
                      </span>
                    )}
                    {isActive && (
                      <span className="prov-status-badge prov-status-measured">
                        {dict.activeInLabLabel}
                      </span>
                    )}
                    <details
                      className="custom-rev-details"
                      data-testid={`custom-mat-rev-${rev.profileId}`}
                    >
                      <summary>{t.parameters.customMaterialActions.versionDetailsToggle}</summary>
                      <span>{formatCustomRevisionMetadata(rev, locale)}</span>
                    </details>
                  </div>
                </div>

                <div className="custom-mat-card-meta">
                  <span>{dict.structureClasses[rev.structureClass]}</span>
                  <span>
                    L<sub>a</sub>{' '}
                    {formatFixedLocale(resolved.thicknessDomain.referenceThicknessM * 1000, 2, locale)}{' '}
                    {t.units.millimeters} (
                    {resolved.thicknessDomain.adjustable
                      ? dict.thicknessModes.adjustable
                      : dict.thicknessModes.fixed}
                    )
                  </span>
                  {typeof rev.characterization.precursor === 'string' &&
                    rev.characterization.precursor.trim().length > 0 && (
                      <span>
                        {dict.precursorLabel}: {rev.characterization.precursor}
                      </span>
                    )}
                </div>

                {resolved.inheritedParameters.length > 0 && (
                  <div className="custom-mat-inherited-note">
                    {dict.inheritedBannerTitle} ({rev.fallbackReferenceAnodeId}):{' '}
                    {resolved.inheritedParameters.map((p) => p.key).join(', ')}
                  </div>
                )}

                {!check.valid && (
                  <div className="inline-warn" style={{ marginTop: 4 }}>
                    {check.errors[0]}
                  </div>
                )}

                <div className="custom-mat-card-actions">
                  <button
                    type="button"
                    className="btn-small btn-primary"
                    data-testid={`custom-mat-use-${rev.profileId}`}
                    disabled={isL0 || !check.valid || isActive}
                    onClick={() => onActivateCustomAnode(rev)}
                  >
                    {isActive ? dict.activeInLabLabel : dict.useInLabBtn}
                  </button>
                  <button
                    type="button"
                    className="btn-small"
                    data-testid={`custom-mat-compare-${rev.profileId}`}
                    disabled={isL0 || !check.valid}
                    onClick={() => {
                      setCompareSourceRev(rev);
                      setCompareTargetId(
                        rev.fallbackReferenceAnodeId && rev.fallbackReferenceAnodeId !== rev.profileId
                          ? rev.fallbackReferenceAnodeId
                          : 'carbon-felt'
                      );
                    }}
                  >
                    {dict.compareVsRefBtn}
                  </button>
                  <button
                    type="button"
                    className="btn-small"
                    data-testid={`custom-mat-edit-${rev.profileId}`}
                    onClick={() => openEditorWithDraft(revisionToDraft(rev), rev)}
                  >
                    {dict.editNewRevBtn}
                  </button>
                  <button
                    type="button"
                    className="btn-small"
                    data-testid={`custom-mat-history-${rev.profileId}`}
                    onClick={() =>
                      setHistoryProfileId((prev) => (prev === rev.profileId ? null : rev.profileId))
                    }
                  >
                    {dict.historyBtn} ({histCount})
                  </button>
                  <button
                    type="button"
                    className="btn-small"
                    data-testid={`custom-mat-archive-${rev.profileId}`}
                    onClick={() => {
                      const result = onUpdateLibrary(
                        setCustomAnodeArchivedInStore(library, rev.profileId, !rev.archived)
                      );
                      if (!(result && result.ok === true)) {
                        setImportSuccess(null);
                        setSessionOnlyNotice(t.parameters.customPersistence.sessionOnlySaveNote);
                      } else {
                        setSessionOnlyNotice(null);
                      }
                    }}
                  >
                    {rev.archived ? dict.unarchiveBtn : dict.archiveBtn}
                  </button>
                </div>
              </article>
            );
          })
        )}
      </div>

      {/* Immutable Revision History Viewer */}
      {historyEntry && (
        <div className="custom-mat-subcard" data-testid="custom-mat-history-panel">
          <div className="row-between">
            <strong>{dict.historyTitle}</strong>
            <button
              type="button"
              className="btn-small"
              aria-label={dict.compareCloseBtn}
              onClick={() => setHistoryProfileId(null)}
            >
              ×
            </button>
          </div>
          <small className="catalog-note">{dict.historyImmutableNote}</small>
          <ul className="custom-mat-history-list">
            {[...historyEntry.revisions].reverse().map((rev) => {
              const revCheck = validateCustomAnodeProfile(rev, {
                fidelity: config.fidelity === 'L0' ? 'L1' : config.fidelity,
                verifyContentHash: false,
              });
              return (
                <li key={rev.revisionId} className="custom-mat-history-item">
                  <div>
                    <strong>
                      {dict.revisionBadgePrefix} {rev.revisionNumber}
                    </strong>{' '}
                    <code>{rev.revisionId}</code> · {rev.name}
                    <div className="custom-mat-history-ts">
                      {rev.createdAtUtc.slice(0, 19).replace('T', ' ')} UTC
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn-small"
                    disabled={isL0 || !revCheck.valid}
                    onClick={() => onActivateCustomAnode(rev)}
                  >
                    {dict.historyActivateRevBtn}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Structured Two-Section Custom Anode Editor */}
      {editorOpen && (
        <div className="custom-mat-editor" data-testid="custom-mat-editor">
          <div className="row-between">
            <h4>{editingBaseRev ? dict.editorTitleEdit : dict.editorTitleNew}</h4>
            <button
              type="button"
              className="btn-small"
              data-testid="custom-mat-cancel-btn"
              onClick={() => {
                setEditorOpen(false);
                setEditingBaseRev(null);
              }}
            >
              {dict.cancelEditorBtn}
            </button>
          </div>
          <small className="catalog-note">{dict.editorRevisionNote}</small>

          {/* Identity Fields */}
          <div className="custom-mat-form-grid">
            <label className="custom-mat-field">
              <span>{dict.nameLabel}</span>
              <input
                type="text"
                data-testid="custom-mat-name-input"
                value={draft.name}
                onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
              />
            </label>
            <label className="custom-mat-field">
              <span>{dict.sampleCodeLabel}</span>
              <input
                type="text"
                data-testid="custom-mat-sample-input"
                value={draft.sampleCode ?? ''}
                onChange={(e) => setDraft((prev) => ({ ...prev, sampleCode: e.target.value }))}
              />
            </label>
            <label className="custom-mat-field">
              <span>{dict.structureClassLabel}</span>
              <select
                data-testid="custom-mat-structure-select"
                value={draft.structureClass}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    structureClass: e.target.value as CustomAnodeStructureClass,
                  }))
                }
              >
                {VALID_CUSTOM_STRUCTURE_CLASSES.map((sc) => (
                  <option key={sc} value={sc}>
                    {dict.structureClasses[sc]}
                  </option>
                ))}
              </select>
            </label>
            <label className="custom-mat-field">
              <span>{dict.colorLabel}</span>
              <input
                type="color"
                value={draft.color}
                onChange={(e) => setDraft((prev) => ({ ...prev, color: e.target.value }))}
              />
            </label>
          </div>

          <label className="custom-mat-field" style={{ marginTop: 6 }}>
            <span>{dict.fallbackBaselineLabel}</span>
            <select
              data-testid="custom-mat-fallback-select"
              value={draft.fallbackReferenceAnodeId ?? ''}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  fallbackReferenceAnodeId: e.target.value || null,
                }))
              }
            >
              <option value="">{dict.fallbackNoneOption}</option>
              {ANODE_MATERIALS.map((m) => (
                <option key={m.id} value={m.id}>
                  {t.research.materialLabels.anodes[m.id]?.name ?? m.name} ({m.id})
                </option>
              ))}
            </select>
            <small className="catalog-note">{dict.fallbackHelp}</small>
          </label>

          {/* Section A: Solver-Active Parameters */}
          <div className="custom-mat-section-block">
            <h5>{dict.solverSectionTitle}</h5>
            <small className="catalog-note">{dict.solverSectionSubtitle}</small>

            <div className="custom-mat-param-list">
              {CUSTOM_ANODE_SOLVER_PARAM_KEYS.map((key) => {
                const dom = CUSTOM_ANODE_SOLVER_PARAM_DOMAINS[key];
                const qty = draft.solverParameters[key];
                const isUnknown = qty.status === 'unknown';
                const displayUnit = key === 'referenceThicknessM' ? 'mm' : dom.unit;
                const minDisp = key === 'referenceThicknessM' ? dom.min * 1000 : dom.min;
                const maxDisp = key === 'referenceThicknessM' ? dom.max * 1000 : dom.max;

                return (
                  <div className="custom-mat-param-row" key={key} data-testid={`custom-mat-param-${key}`}>
                    <div className="custom-mat-param-head">
                      <strong>{dict.solverParams[key].label}</strong>
                      <span className="prov-chip">
                        {displayUnit} · {dict.solverParams[key].scopeTag}
                      </span>
                    </div>
                    <div className="custom-mat-param-inputs">
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={`${dict.solverParams[key].label} (${displayUnit})`}
                        data-testid={`custom-mat-input-${key}`}
                        disabled={isUnknown}
                        placeholder={
                          isUnknown
                            ? dict.unknownPlaceholder
                            : `${formatCompactLocaleNumber(minDisp, locale)}–${formatCompactLocaleNumber(maxDisp, locale)}`
                        }
                        value={isUnknown ? '' : (paramTextMap[key] ?? '')}
                        onChange={(e) =>
                          setParamTextMap((prev) => ({ ...prev, [key]: e.target.value }))
                        }
                      />
                      <select
                        aria-label={`${dict.solverParams[key].label} ${dict.statusCol}`}
                        data-testid={`custom-mat-status-${key}`}
                        value={qty.status}
                        onChange={(e) =>
                          handleParamStatusChange(key, e.target.value as CustomParameterStatus)
                        }
                      >
                        {VALID_CUSTOM_PARAMETER_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {dict.statuses[st]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="custom-mat-param-meta">
                      <span>
                        {dict.domainPrefix}: {formatCompactLocaleNumber(minDisp, locale)}–
                        {formatCompactLocaleNumber(maxDisp, locale)} {displayUnit}
                      </span>
                      {!isUnknown && (
                        <input
                          type="text"
                          className="custom-mat-source-input"
                          aria-label={`${dict.solverParams[key].label} ${dict.sourceCol}`}
                          placeholder={dict.sourceCol}
                          value={qty.source}
                          onChange={(e) => handleParamSourceChange(key, e.target.value)}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Thickness Mode & Basis */}
            <div className="custom-mat-form-grid" style={{ marginTop: 8 }}>
              <label className="custom-mat-field">
                <span>{dict.thicknessModeLabel}</span>
                <select
                  data-testid="custom-mat-thickness-mode"
                  value={draft.solverParameters.thicknessMode}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      solverParameters: {
                        ...prev.solverParameters,
                        thicknessMode: e.target.value as CustomAnodeThicknessMode,
                      },
                    }))
                  }
                >
                  <option value="adjustable">{dict.thicknessModes.adjustable}</option>
                  <option value="fixed">{dict.thicknessModes.fixed}</option>
                </select>
              </label>
              <label className="custom-mat-field">
                <span>{dict.thicknessBasisLabel}</span>
                <select
                  data-testid="custom-mat-thickness-basis"
                  value={draft.solverParameters.thicknessBasis}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      solverParameters: {
                        ...prev.solverParameters,
                        thicknessBasis: e.target.value as CustomAnodeThicknessBasis,
                      },
                    }))
                  }
                >
                  {VALID_CUSTOM_THICKNESS_BASES.map((b) => (
                    <option key={b} value={b}>
                      {dict.thicknessBases[b]}
                    </option>
                  ))}
                </select>
              </label>
              {draft.solverParameters.thicknessMode === 'adjustable' && (
                <>
                  <label className="custom-mat-field">
                    <span>{dict.thicknessMinLabel}</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={thickMinText}
                      onChange={(e) => setThickMinText(e.target.value)}
                    />
                  </label>
                  <label className="custom-mat-field">
                    <span>{dict.thicknessMaxLabel}</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={thickMaxText}
                      onChange={(e) => setThickMaxText(e.target.value)}
                    />
                  </label>
                </>
              )}
            </div>
          </div>

          {/* Section B: Strictly Quarantined Information-Only Characterization */}
          <div className="custom-mat-section-block custom-mat-info-only-block">
            <h5>{dict.charSectionTitle}</h5>
            <div className="inline-info" data-testid="custom-mat-quarantine-banner">
              {dict.charQuarantineBanner}
            </div>
            <div className="custom-mat-form-grid" style={{ marginTop: 6 }}>
              <label className="custom-mat-field">
                <span>{dict.precursorLabel}</span>
                <input
                  type="text"
                  data-testid="custom-mat-precursor-input"
                  value={draft.characterization.precursor ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      characterization: { ...prev.characterization, precursor: e.target.value },
                    }))
                  }
                />
              </label>
              <label className="custom-mat-field">
                <span>{dict.batchIdLabel}</span>
                <input
                  type="text"
                  value={draft.characterization.batchId ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      characterization: { ...prev.characterization, batchId: e.target.value },
                    }))
                  }
                />
              </label>
              <label className="custom-mat-field">
                <span>{dict.variantLabel}</span>
                <input
                  type="text"
                  value={draft.characterization.variantLabel ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      characterization: { ...prev.characterization, variantLabel: e.target.value },
                    }))
                  }
                />
              </label>
              <label className="custom-mat-field">
                <span>{dict.betAreaLabel}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  data-testid="custom-mat-bet-input"
                  value={betText}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setBetText(nextVal);
                    if (nextVal.trim().length === 0) {
                      setBetStatus('unknown');
                    } else if (betStatus === 'unknown') {
                      setBetStatus(draft.isIllustrativeTemplate ? 'illustrative' : 'assumed');
                    }
                  }}
                />
              </label>
              <label className="custom-mat-field">
                <span>{dict.betStatusLabel}</span>
                <select
                  data-testid="custom-mat-bet-status"
                  value={betStatus}
                  onChange={(e) => {
                    const nextSt = e.target.value as CustomParameterStatus;
                    setBetStatus(nextSt);
                    if (nextSt === 'unknown') {
                      setBetText('');
                    }
                  }}
                >
                  {VALID_CUSTOM_PARAMETER_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {dict.statuses[st]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="custom-mat-field">
                <span>{dict.pyrolysisTempLabel}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={pyroTempText}
                  onChange={(e) => setPyroTempText(e.target.value)}
                />
              </label>
              <label className="custom-mat-field">
                <span>{dict.pyrolysisAtmLabel}</span>
                <input
                  type="text"
                  value={draft.characterization.pyrolysisAtmosphere ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      characterization: {
                        ...prev.characterization,
                        pyrolysisAtmosphere: e.target.value,
                      },
                    }))
                  }
                />
              </label>
              <label className="custom-mat-field">
                <span>{dict.activationLabel}</span>
                <input
                  type="text"
                  value={draft.characterization.activationTreatment ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      characterization: {
                        ...prev.characterization,
                        activationTreatment: e.target.value,
                      },
                    }))
                  }
                />
              </label>
              <label className="custom-mat-field">
                <span>{dict.ramanLabel}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={ramanText}
                  onChange={(e) => setRamanText(e.target.value)}
                />
              </label>
              <label className="custom-mat-field">
                <span>{dict.elementalLabel}</span>
                <input
                  type="text"
                  value={draft.characterization.elementalComposition ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      characterization: {
                        ...prev.characterization,
                        elementalComposition: e.target.value,
                      },
                    }))
                  }
                />
              </label>
              <label className="custom-mat-field">
                <span>{dict.contactAngleLabel}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={contactAngleText}
                  onChange={(e) => setContactAngleText(e.target.value)}
                />
              </label>
              <label className="custom-mat-field">
                <span>{dict.bulkDensityLabel}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={bulkDensityText}
                  onChange={(e) => setBulkDensityText(e.target.value)}
                />
              </label>
              <label className="custom-mat-field">
                <span>{dict.sourceLinkLabel}</span>
                <input
                  type="text"
                  value={draft.characterization.sourceCitationOrLink ?? ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      characterization: {
                        ...prev.characterization,
                        sourceCitationOrLink: e.target.value,
                      },
                    }))
                  }
                />
              </label>
            </div>
            <label className="custom-mat-field" style={{ marginTop: 6 }}>
              <span>{dict.labNotesLabel}</span>
              <textarea
                rows={2}
                value={draft.characterization.labNotes ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    characterization: { ...prev.characterization, labNotes: e.target.value },
                  }))
                }
              />
            </label>
          </div>

          {editorPreviewValidation && editorPreviewValidation.inherited.length > 0 && (
            <div className="inline-info" style={{ marginTop: 6 }}>
              <strong>{dict.inheritedBannerTitle}:</strong>{' '}
              {editorPreviewValidation.inherited.join(', ')}
            </div>
          )}

          {(editorErrors.length > 0 ||
            (editorPreviewValidation && editorPreviewValidation.errors.length > 0)) && (
            <div className="inline-warn" role="alert" style={{ marginTop: 6 }} data-testid="custom-mat-editor-errors">
              <strong>{dict.validationBlockedTitle}</strong>
              <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>
                {(editorErrors.length > 0
                  ? editorErrors
                  : editorPreviewValidation?.errors ?? []
                ).map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="custom-mat-editor-footer">
            <button
              type="button"
              className="btn-small"
              data-testid="custom-mat-save-btn"
              onClick={() => handleSaveEditor(false)}
            >
              {editingBaseRev ? dict.saveNewRevisionBtn : dict.saveNewProfileBtn}
            </button>
            <button
              type="button"
              className="btn-primary"
              data-testid="custom-mat-save-activate-btn"
              disabled={isL0}
              onClick={() => handleSaveEditor(true)}
            >
              {dict.saveAndActivateBtn}
            </button>
          </div>
        </div>
      )}

      {/* Inline Matched Reference Comparison Card */}
      {compareSourceRev && (
        <div className="custom-mat-subcard" data-testid="custom-mat-compare-card">
          <div className="row-between">
            <strong>
              {dict.compareTitle}: {formatCustomMaterialDisplayName(compareSourceRev.name)}
            </strong>
            <button
              type="button"
              className="btn-small"
              onClick={() => setCompareSourceRev(null)}
            >
              {dict.compareCloseBtn}
            </button>
          </div>
          <small className="catalog-note">{dict.compareSubtitle}</small>

          <label className="custom-mat-field" style={{ marginTop: 6 }}>
            <span>{dict.compareTargetLabel}</span>
            <select
              data-testid="custom-mat-compare-target-select"
              value={compareTargetId}
              onChange={(e) => setCompareTargetId(e.target.value)}
            >
              <optgroup label={dict.compareBuiltInGroup}>
                {ANODE_MATERIALS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {t.research.materialLabels.anodes[m.id]?.name ?? m.name}
                  </option>
                ))}
              </optgroup>
              {allLatestRevisions.filter((r) => r.profileId !== compareSourceRev.profileId).length >
                0 && (
                <optgroup label={dict.compareCustomGroup}>
                  {allLatestRevisions
                    .filter((r) => r.profileId !== compareSourceRev.profileId)
                    .map((r) => (
                      <option key={r.profileId} value={r.profileId}>
                        {formatCustomMaterialDisplayName(r.name)}
                      </option>
                    ))}
                </optgroup>
              )}
            </select>
          </label>

          {inlineCompare.error && (
            <div className="inline-warn" role="alert" style={{ marginTop: 6 }}>
              {inlineCompare.error}
            </div>
          )}

          {inlineCompare.result && (() => {
            const cmp = inlineCompare.result;
            const polA = cmp.sideA.polarization;
            const polB = cmp.sideB.polarization;
            const maxJ = Math.max(
              0.2,
              ...polA.map((p) => p.currentDensityApm2),
              ...polB.map((p) => p.currentDensityApm2)
            );
            const maxV = Math.max(
              200,
              ...polA.map((p) => p.voltageV * 1000),
              ...polB.map((p) => p.voltageV * 1000)
            );
            const maxP = Math.max(
              10,
              ...polA.map((p) => p.powerDensityWpm2 * 1000),
              ...polB.map((p) => p.powerDensityWpm2 * 1000)
            );
            const w = 420;
            const h = 190;
            const padL = 42;
            const padR = 44;
            const padT = 22;
            const padB = 30;
            const plotW = w - padL - padR;
            const plotH = h - padT - padB;
            const xOf = (j: number) => padL + (Math.max(0, j) / maxJ) * plotW;
            const yVOf = (vMv: number) => padT + (1 - Math.max(0, vMv) / maxV) * plotH;
            const yPOf = (pMw: number) => padT + (1 - Math.max(0, pMw) / maxP) * plotH;
            const poly = (pts: readonly { x: number; y: number }[]) =>
              pts.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
            const vLineA = poly(polA.map((p) => ({ x: xOf(p.currentDensityApm2), y: yVOf(p.voltageV * 1000) })));
            const vLineB = poly(polB.map((p) => ({ x: xOf(p.currentDensityApm2), y: yVOf(p.voltageV * 1000) })));
            const pLineA = poly(
              polA.map((p) => ({ x: xOf(p.currentDensityApm2), y: yPOf(p.powerDensityWpm2 * 1000) }))
            );
            const pLineB = poly(
              polB.map((p) => ({ x: xOf(p.currentDensityApm2), y: yPOf(p.powerDensityWpm2 * 1000) }))
            );
            const targetCustomRev = isCustomAnodeId(compareTargetId)
              ? (allLatestRevisions.find((r) => r.profileId === compareTargetId) ?? null)
              : null;

            return (
            <>
              {cmp.strippedOverrides &&
                cmp.strippedOverrides.length > 0 && (
                  <div className="inline-info" style={{ marginTop: 6 }}>
                    {dict.compareStrippedOverridesPrefix}:{' '}
                    <code>{cmp.strippedOverrides.join(', ')}</code>
                  </div>
                )}

              <div style={{ marginTop: 8 }}>
                <svg
                  ref={compareSvgRef}
                  viewBox={`0 0 ${w} ${h}`}
                  width="100%"
                  role="img"
                  aria-label={dict.comparePlotAriaLabel}
                  data-testid="custom-mat-compare-svg"
                  style={{ display: 'block', maxWidth: '100%', height: 'auto' }}
                >
                  <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="var(--chart-axis)" strokeWidth="1" />
                  <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="var(--chart-axis)" strokeWidth="1" />
                  <line x1={padL + plotW} y1={padT} x2={padL + plotW} y2={padT + plotH} stroke="var(--chart-axis)" strokeWidth="1" />
                  {[0.25, 0.5, 0.75].map((f) => {
                    const y = padT + (1 - f) * plotH;
                    return (
                      <line
                        key={f}
                        x1={padL}
                        y1={y}
                        x2={padL + plotW}
                        y2={y}
                        stroke="var(--border)"
                        strokeDasharray="2 3"
                        strokeWidth="0.7"
                      />
                    );
                  })}
                  {vLineB && <polyline fill="none" stroke="var(--chart-blue)" strokeWidth="1.5" strokeDasharray="4 3" points={vLineB} />}
                  {vLineA && <polyline fill="none" stroke="var(--chart-teal)" strokeWidth="2.1" points={vLineA} />}
                  {pLineB && <polyline fill="none" stroke="var(--chart-violet)" strokeWidth="1.5" strokeDasharray="4 3" points={pLineB} />}
                  {pLineA && <polyline fill="none" stroke="var(--chart-amber)" strokeWidth="2.1" points={pLineA} />}
                  <circle
                    cx={xOf(cmp.sideA.polarizationAnalysis.fixedLoadPoint.currentDensityApm2)}
                    cy={yPOf(cmp.sideA.polarizationAnalysis.fixedLoadPowerDensityMWpm2)}
                    r="3.2"
                    fill="var(--chart-amber)"
                  />
                  <circle
                    cx={xOf(cmp.sideB.polarizationAnalysis.fixedLoadPoint.currentDensityApm2)}
                    cy={yPOf(cmp.sideB.polarizationAnalysis.fixedLoadPowerDensityMWpm2)}
                    r="3.0"
                    fill="var(--chart-violet)"
                  />
                  <text x={padL} y={13} fill="var(--chart-teal)" fontSize="9" fontWeight="600">
                    V (A — / B --)
                  </text>
                  <text x={padL + plotW} y={13} textAnchor="end" fill="var(--chart-amber)" fontSize="9" fontWeight="600">
                    P/A_a (A — / B --)
                  </text>
                  <text x={padL - 4} y={padT + 4} textAnchor="end" fill="var(--muted)" fontSize="8">
                    {formatFixedLocale(maxV, 0, locale)}
                  </text>
                  <text x={padL - 4} y={padT + plotH} textAnchor="end" fill="var(--muted)" fontSize="8">
                    0
                  </text>
                  <text x={padL + plotW + 4} y={padT + 4} fill="var(--muted)" fontSize="8">
                    {formatFixedLocale(maxP, 0, locale)}
                  </text>
                  <text x={padL + plotW + 4} y={padT + plotH} fill="var(--muted)" fontSize="8">
                    0
                  </text>
                  <text x={padL + plotW / 2} y={h - 6} textAnchor="middle" fill="var(--muted)" fontSize="9">
                    j_a [A/m²] (0–{formatFixedLocale(maxJ, 2, locale)}) · V [{t.units.millivolts}] / P [{t.units.milliwattsPerM2}]
                  </text>
                </svg>
              </div>

              <table className="compare-table" style={{ marginTop: 6 }} data-testid="custom-mat-compare-table">
                <thead>
                  <tr>
                    <th>{dict.compareMetricCol}</th>
                    <th>{dict.compareCustomCol}</th>
                    <th>{dict.compareRefCol}</th>
                    <th>{dict.compareDeltaCol}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>{dict.compareFixedPower}</td>
                    <td>
                      {formatFixedLocale(
                        cmp.sideA.polarizationAnalysis.fixedLoadPowerDensityMWpm2,
                        1,
                        locale
                      )}{' '}
                      {t.units.milliwattsPerM2}
                    </td>
                    <td>
                      {formatFixedLocale(
                        cmp.sideB.polarizationAnalysis.fixedLoadPowerDensityMWpm2,
                        1,
                        locale
                      )}{' '}
                      {t.units.milliwattsPerM2}
                    </td>
                    <td>
                      {formatSignedLocale(
                        cmp.sideA.polarizationAnalysis.fixedLoadPowerDensityMWpm2 -
                          cmp.sideB.polarizationAnalysis.fixedLoadPowerDensityMWpm2,
                        1,
                        locale
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td>{dict.comparePeakPower}</td>
                    <td>
                      {formatFixedLocale(
                        cmp.sideA.polarizationAnalysis.peakPowerDensityMWpm2,
                        1,
                        locale
                      )}{' '}
                      {t.units.milliwattsPerM2}
                    </td>
                    <td>
                      {formatFixedLocale(
                        cmp.sideB.polarizationAnalysis.peakPowerDensityMWpm2,
                        1,
                        locale
                      )}{' '}
                      {t.units.milliwattsPerM2}
                    </td>
                    <td>
                      {formatSignedLocale(
                        cmp.sideA.polarizationAnalysis.peakPowerDensityMWpm2 -
                          cmp.sideB.polarizationAnalysis.peakPowerDensityMWpm2,
                        1,
                        locale
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td>{dict.compareOptimalLoad}</td>
                    <td>
                      {cmp.sideA.polarizationAnalysis.optimalResistanceOhm !== null
                        ? `${formatFixedLocale(cmp.sideA.polarizationAnalysis.optimalResistanceOhm, 0, locale)} ${t.units.ohms}`
                        : '—'}
                    </td>
                    <td>
                      {cmp.sideB.polarizationAnalysis.optimalResistanceOhm !== null
                        ? `${formatFixedLocale(cmp.sideB.polarizationAnalysis.optimalResistanceOhm, 0, locale)} ${t.units.ohms}`
                        : '—'}
                    </td>
                    <td>—</td>
                  </tr>
                  <tr>
                    <td>{dict.compareVoltage}</td>
                    <td>
                      {formatFixedLocale(
                        cmp.sideA.snapshot.outputs.voltageV * 1000,
                        0,
                        locale
                      )}{' '}
                      {t.units.millivolts}
                    </td>
                    <td>
                      {formatFixedLocale(
                        cmp.sideB.snapshot.outputs.voltageV * 1000,
                        0,
                        locale
                      )}{' '}
                      {t.units.millivolts}
                    </td>
                    <td>
                      {formatSignedLocale(
                        (cmp.sideA.snapshot.outputs.voltageV -
                          cmp.sideB.snapshot.outputs.voltageV) *
                          1000,
                        0,
                        locale,
                        t.units.millivolts
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td>{dict.compareOhmicR}</td>
                    <td>
                      {formatFixedLocale(
                        cmp.sideA.snapshot.outputs.effectiveInternalResistanceOhm,
                        1,
                        locale
                      )}{' '}
                      {t.units.ohms}
                    </td>
                    <td>
                      {formatFixedLocale(
                        cmp.sideB.snapshot.outputs.effectiveInternalResistanceOhm,
                        1,
                        locale
                      )}{' '}
                      {t.units.ohms}
                    </td>
                    <td>
                      {formatSignedLocale(
                        cmp.sideA.snapshot.outputs.effectiveInternalResistanceOhm -
                          cmp.sideB.snapshot.outputs.effectiveInternalResistanceOhm,
                        1,
                        locale,
                        t.units.ohms
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td>{dict.compareCe}</td>
                    <td>
                      {formatFixedLocale(
                        cmp.sideA.snapshot.outputs.instantaneousCe * 100,
                        1,
                        locale
                      )}
                      %
                    </td>
                    <td>
                      {formatFixedLocale(
                        cmp.sideB.snapshot.outputs.instantaneousCe * 100,
                        1,
                        locale
                      )}
                      %
                    </td>
                    <td>
                      {formatSignedLocale(
                        (cmp.sideA.snapshot.outputs.instantaneousCe -
                          cmp.sideB.snapshot.outputs.instantaneousCe) *
                          100,
                        1,
                        locale
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td>{dict.compareLimiting}</td>
                    <td colSpan={3}>
                      <strong>A:</strong>{' '}
                      {
                        t.research.diagnostics.regimes[
                          cmp.sideA.limitingDiagnosis.primaryMechanism
                        ]
                      }
                      <br />
                      <strong>B:</strong>{' '}
                      {
                        t.research.diagnostics.regimes[
                          cmp.sideB.limitingDiagnosis.primaryMechanism
                        ]
                      }
                    </td>
                  </tr>
                </tbody>
              </table>

              <div className="custom-mat-io-row" style={{ marginTop: 6 }}>
                <button
                  type="button"
                  className="btn-small"
                  data-testid="custom-mat-compare-export-svg"
                  onClick={() => {
                    exportCustomMaterialCompareSvg(compareSvgRef.current, cmp, compareSourceRev, {
                      locale,
                      targetCustomRev,
                    });
                  }}
                >
                  {dict.compareExportSvgBtn}
                </button>
                <button
                  type="button"
                  className="btn-small"
                  data-testid="custom-mat-compare-export-json"
                  onClick={() =>
                    downloadBlobSafe(
                      `mfc-lab-compare-${compareSourceRev.revisionId}-vs-${compareTargetId}.json`,
                      serializeSimulationJson(
                        {
                          exportedAtUtc: new Date().toISOString(),
                          customAnodeRevision: compareSourceRev,
                          comparison: cmp,
                        },
                        2
                      ),
                      'application/json'
                    )
                  }
                >
                  {dict.compareExportJsonBtn}
                </button>
                <button
                  type="button"
                  className="btn-small"
                  data-testid="custom-mat-compare-export-csv"
                  onClick={() => {
                    downloadBlobSafe(
                      `mfc-lab-compare-${compareSourceRev.revisionId}-vs-${compareTargetId}.csv`,
                      formatCustomMaterialCompareCsv(cmp, compareSourceRev),
                      'text/csv'
                    );
                  }}
                >
                  {dict.compareExportCsvBtn}
                </button>
              </div>
            </>
            );
          })()}
        </div>
      )}

      {/* Reproducible JSON & CSV Export / Import */}
      <div className="custom-mat-io-section" data-testid="custom-mat-io-section">
        <span className="field-sub-label">{dict.ioSectionTitle}</span>
        <small className="catalog-note" style={{ margin: 0 }}>
          {dict.csvNarrowerNotice}
        </small>
        <div className="custom-mat-io-row">
          <button
            type="button"
            className="btn-small"
            data-testid="custom-mat-export-json"
            disabled={allLatestRevisions.length === 0}
            onClick={handleExportLibraryJson}
          >
            {dict.exportJsonBtn}
          </button>
          <button
            type="button"
            className="btn-small"
            data-testid="custom-mat-export-csv"
            disabled={allLatestRevisions.length === 0}
            onClick={handleExportLibraryCsv}
          >
            {dict.exportCsvBtn}
          </button>
          <button
            type="button"
            className="btn-small"
            data-testid="custom-mat-import-btn"
            onClick={() => fileInputRef.current?.click()}
          >
            {dict.importFileBtn}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.csv,application/json,text/csv"
            data-testid="custom-mat-import-input"
            style={{ display: 'none' }}
            onChange={(e) => {
              void handleImportFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>
        {importSuccess && (
          <div className="inline-info" style={{ marginTop: 6 }} data-testid="custom-mat-import-success">
            {importSuccess}
          </div>
        )}
        {importErrors.length > 0 && (
          <div className="inline-warn" role="alert" style={{ marginTop: 6 }} data-testid="custom-mat-import-error">
            <strong>{dict.importErrorTitle}</strong>
            <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>
              {importErrors.map((err, i) => (
                <li key={i}>{err}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
