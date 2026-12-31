/**
 * Normalized Local-First Persistence, Recovery & Display-Name Contract
 * for Custom Anode, Cathode & Membrane/Separator Libraries (GitHub Issues #65, #45, #64 B).
 *
 * Core safety guarantees:
 * 1. Explicit discriminated union `CustomLibraryPersistResult`: callers MUST check `result.ok === true`
 *    and NEVER infer persistence success from JS object truthiness (`Boolean({ ok: false }) === true`).
 * 2. Distinguishes `denied` (SecurityError / blocked storage API / unavailable localStorage),
 *    `quota` (QuotaExceededError / NS_ERROR_DOM_QUOTA_REACHED / legacy code 22 or 1014),
 *    `serialization` (JSON.stringify TypeError), and `unknown` failures cleanly.
 * 3. Multi-library failure isolation: clearing a library's session-only warning happens ONLY after
 *    a verified `ok: true` write for THAT specific library; concurrent failures in two or more
 *    libraries never mask or prematurely clear each other.
 * 4. Recovery without duplication: retrying persists the idempotent immutable-revision store as-is,
 *    and JSON recovery export produces validated bundles compatible with the canonical importers.
 * 5. Exact user-entered display names (#64 B): `formatCustomMaterialDisplayName` returns the exact
 *    stored user name with ZERO `(rev-...)` suffix or hash, while keeping immutable `profileId`,
 *    `revisionId`, and `contentHash` intact for storage, manifests, exports, and optional details.
 */

import type {
  CustomCathodeLibraryStore,
  CustomCathodeProfileRevision,
  CustomMembraneLibraryStore,
  CustomMembraneProfileRevision,
} from './customComponents.ts';
import type {
  CustomAnodeLibraryStore,
  CustomAnodeProfileRevision,
} from './customMaterials.ts';

export type CustomLibraryKind = 'anode' | 'cathode' | 'membrane';

export const CUSTOM_LIBRARY_KINDS: readonly CustomLibraryKind[] = [
  'anode',
  'cathode',
  'membrane',
] as const;

export const CUSTOM_LIBRARY_STORAGE_KEYS: Readonly<Record<CustomLibraryKind, string>> = Object.freeze({
  anode: 'mfc-lab-custom-anodes-v1',
  cathode: 'mfc-lab-custom-cathodes-v1',
  membrane: 'mfc-lab-custom-membranes-v1',
});

export type CustomLibraryPersistErrorKind =
  | 'denied'
  | 'quota'
  | 'serialization'
  | 'unknown';

export type CustomLibraryPersistOperation =
  | 'create'
  | 'edit'
  | 'import'
  | 'archive'
  | 'retry'
  | 'save';

export type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export interface CustomLibraryPersistSuccess {
  readonly ok: true;
  readonly library: CustomLibraryKind;
  readonly storageKey: string;
  readonly bytesWritten: number;
  readonly savedAtUtc: string;
}

export interface CustomLibraryPersistFailure {
  readonly ok: false;
  readonly library: CustomLibraryKind;
  readonly storageKey: string;
  readonly errorKind: CustomLibraryPersistErrorKind;
  readonly message: string;
  /** Back-compat alias identical to `message` for callers reading `.error`. */
  readonly error: string;
  readonly retryable: boolean;
}

export type CustomLibraryPersistResult =
  | CustomLibraryPersistSuccess
  | CustomLibraryPersistFailure;

export interface ClassifiedStorageError {
  readonly errorKind: CustomLibraryPersistErrorKind;
  readonly message: string;
  readonly retryable: boolean;
}

/**
 * Classifies a storage exception or message into a deterministic `errorKind` and `retryable` flag.
 */
export function classifyStorageError(err: unknown): ClassifiedStorageError {
  if (err && typeof err === 'object') {
    const rec = err as { name?: unknown; message?: unknown; code?: unknown };
    const name = typeof rec.name === 'string' ? rec.name : '';
    const message =
      typeof rec.message === 'string' && rec.message.trim().length > 0
        ? rec.message.trim()
        : name || 'Browser storage write failed';
    const code = typeof rec.code === 'number' ? rec.code : undefined;

    if (
      name === 'QuotaExceededError' ||
      name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      code === 22 ||
      code === 1014 ||
      /quota|exceeded|storage\s+full|insufficient\s+storage/i.test(message)
    ) {
      return {
        errorKind: 'quota',
        message,
        retryable: true,
      };
    }

    if (
      name === 'SecurityError' ||
      name === 'NotAllowedError' ||
      name === 'InvalidAccessError' ||
      /denied|security|blocked|unavailable|storage\s+is\s+disabled|access.*storage|localstorage.*unavailable/i.test(
        message
      )
    ) {
      return {
        errorKind: 'denied',
        message,
        retryable: true,
      };
    }

    if (
      name === 'TypeError' &&
      /circular|bigint|json|serialize/i.test(message)
    ) {
      return {
        errorKind: 'serialization',
        message,
        retryable: false,
      };
    }

    return {
      errorKind: 'unknown',
      message,
      retryable: true,
    };
  }

  if (typeof err === 'string' && err.trim().length > 0) {
    const msg = err.trim();
    if (/quota|exceeded|storage\s+full|insufficient\s+storage/i.test(msg)) {
      return { errorKind: 'quota', message: msg, retryable: true };
    }
    if (/denied|security|blocked|unavailable|disabled|access.*storage/i.test(msg)) {
      return { errorKind: 'denied', message: msg, retryable: true };
    }
    if (/circular|bigint|json|serialize/i.test(msg)) {
      return { errorKind: 'serialization', message: msg, retryable: false };
    }
    return { errorKind: 'unknown', message: msg, retryable: true };
  }

  return {
    errorKind: 'unknown',
    message: 'Failed to save custom materials to browser storage',
    retryable: true,
  };
}

/**
 * Safely resolves browser `localStorage` (or explicit `storageOverride`), preserving the exact
 * exception when accessing `globalThis.localStorage` throws `SecurityError` in restricted contexts.
 */
export function resolveStorageAccess(
  storageOverride?: StorageLike | null
):
  | { readonly ok: true; readonly storage: StorageLike }
  | { readonly ok: false; readonly classified: ClassifiedStorageError } {
  if (storageOverride !== undefined) {
    if (storageOverride === null) {
      return {
        ok: false,
        classified: {
          errorKind: 'denied',
          message: 'Browser localStorage is unavailable or disabled in this environment.',
          retryable: true,
        },
      };
    }
    return { ok: true, storage: storageOverride };
  }

  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      const storage = globalThis.localStorage;
      if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
        return { ok: true, storage };
      }
    }
  } catch (err) {
    return {
      ok: false,
      classified: classifyStorageError(err),
    };
  }

  return {
    ok: false,
    classified: {
      errorKind: 'denied',
      message: 'Browser localStorage is unavailable in this environment.',
      retryable: true,
    },
  };
}

/**
 * Safely reads a raw JSON string from storage, returning `null` if unavailable or denied.
 */
export function readCustomLibraryRawPayload(
  storageKey: string,
  storageOverride?: StorageLike | null
): string | null {
  const access = resolveStorageAccess(storageOverride);
  if (!access.ok) return null;
  try {
    return access.storage.getItem(storageKey);
  } catch {
    return null;
  }
}

/**
 * Persists a custom material library payload to browser `localStorage` (or `storageOverride`)
 * with strict error classification (serialization vs denied vs quota vs unknown).
 * Never mutates previously persisted storage on failure (atomic single `setItem` call).
 */
export function persistCustomLibraryPayload(
  library: CustomLibraryKind,
  storageKey: string,
  payload: unknown,
  storageOverride?: StorageLike | null,
  savedAtUtc = new Date().toISOString()
): CustomLibraryPersistResult {
  let serialized: string;
  try {
    const raw = JSON.stringify(payload);
    if (typeof raw !== 'string') {
      const message = 'Custom library payload serialized to an empty/undefined value.';
      return {
        ok: false,
        library,
        storageKey,
        errorKind: 'serialization',
        message,
        error: message,
        retryable: false,
      };
    }
    serialized = raw;
  } catch (err) {
    const message =
      err instanceof Error && err.message.trim().length > 0
        ? err.message.trim()
        : 'Failed to serialize custom library payload to JSON.';
    return {
      ok: false,
      library,
      storageKey,
      errorKind: 'serialization',
      message,
      error: message,
      retryable: false,
    };
  }

  const access = resolveStorageAccess(storageOverride);
  if (!access.ok) {
    return {
      ok: false,
      library,
      storageKey,
      errorKind: access.classified.errorKind,
      message: access.classified.message,
      error: access.classified.message,
      retryable: access.classified.retryable,
    };
  }

  try {
    access.storage.setItem(storageKey, serialized);
    return {
      ok: true,
      library,
      storageKey,
      bytesWritten: serialized.length,
      savedAtUtc,
    };
  } catch (err) {
    const classified = classifyStorageError(err);
    return {
      ok: false,
      library,
      storageKey,
      errorKind: classified.errorKind,
      message: classified.message,
      error: classified.message,
      retryable: classified.retryable,
    };
  }
}

/**
 * Explicitly normalizes BOTH legacy return shapes (`boolean` from pre-#65 `customComponents.ts`
 * and `{ ok: boolean; error?: string }` from pre-#65 `customMaterials.ts`) as well as modern
 * `CustomLibraryPersistResult` objects.
 *
 * CRITICAL SAFETY INVARIANT (#65):
 * NEVER treats a non-null object as success by truthiness — requires `raw.ok === true` strictly!
 */
export function normalizeCustomPersistOutcome(
  library: CustomLibraryKind,
  rawOutcome:
    | boolean
    | { readonly ok: boolean; readonly error?: string; readonly message?: string; readonly errorKind?: CustomLibraryPersistErrorKind; readonly retryable?: boolean; readonly bytesWritten?: number; readonly savedAtUtc?: string; readonly storageKey?: string }
    | null
    | undefined,
  storageKey = CUSTOM_LIBRARY_STORAGE_KEYS[library],
  nowUtc = new Date().toISOString()
): CustomLibraryPersistResult {
  if (rawOutcome === true) {
    return {
      ok: true,
      library,
      storageKey,
      bytesWritten: 0,
      savedAtUtc: nowUtc,
    };
  }

  if (rawOutcome === false) {
    const message = 'Browser storage write returned false (storage denied or quota exceeded).';
    return {
      ok: false,
      library,
      storageKey,
      errorKind: 'unknown',
      message,
      error: message,
      retryable: true,
    };
  }

  if (rawOutcome && typeof rawOutcome === 'object') {
    if (rawOutcome.ok === true) {
      return {
        ok: true,
        library,
        storageKey:
          typeof rawOutcome.storageKey === 'string' && rawOutcome.storageKey.length > 0
            ? rawOutcome.storageKey
            : storageKey,
        bytesWritten:
          typeof rawOutcome.bytesWritten === 'number' && Number.isFinite(rawOutcome.bytesWritten)
            ? rawOutcome.bytesWritten
            : 0,
        savedAtUtc:
          typeof rawOutcome.savedAtUtc === 'string' && rawOutcome.savedAtUtc.length > 0
            ? rawOutcome.savedAtUtc
            : nowUtc,
      };
    }

    const rawMsg =
      typeof rawOutcome.message === 'string' && rawOutcome.message.trim().length > 0
        ? rawOutcome.message.trim()
        : typeof rawOutcome.error === 'string' && rawOutcome.error.trim().length > 0
          ? rawOutcome.error.trim()
          : 'Failed to save custom library to browser storage.';
    const classified = classifyStorageError(rawMsg);
    const errorKind: CustomLibraryPersistErrorKind =
      rawOutcome.errorKind === 'denied' ||
      rawOutcome.errorKind === 'quota' ||
      rawOutcome.errorKind === 'serialization' ||
      rawOutcome.errorKind === 'unknown'
        ? rawOutcome.errorKind
        : classified.errorKind;
    const retryable =
      typeof rawOutcome.retryable === 'boolean' ? rawOutcome.retryable : classified.retryable;

    return {
      ok: false,
      library,
      storageKey:
        typeof rawOutcome.storageKey === 'string' && rawOutcome.storageKey.length > 0
          ? rawOutcome.storageKey
          : storageKey,
      errorKind,
      message: rawMsg,
      error: rawMsg,
      retryable,
    };
  }

  const fallbackMsg = 'Unrecognized persistence outcome (missing explicit ok === true).';
  return {
    ok: false,
    library,
    storageKey,
    errorKind: 'unknown',
    message: fallbackMsg,
    error: fallbackMsg,
    retryable: true,
  };
}

// ============================================================================
// Pure Multi-Library Persistence Failure & Recovery State Machine (#65)
// ============================================================================

export interface CustomLibraryPendingFailure {
  readonly library: CustomLibraryKind;
  readonly errorKind: CustomLibraryPersistErrorKind;
  readonly message: string;
  readonly retryable: boolean;
  readonly failedAtUtc: string;
  readonly operation: CustomLibraryPersistOperation;
  readonly attemptCount: number;
  readonly storageKey: string;
}

export interface CustomLibraryPersistenceState {
  readonly failures: Readonly<Partial<Record<CustomLibraryKind, CustomLibraryPendingFailure>>>;
}

export interface CustomLibraryStoresBundle {
  readonly anode: CustomAnodeLibraryStore;
  readonly cathode: CustomCathodeLibraryStore;
  readonly membrane: CustomMembraneLibraryStore;
}

export function createInitialCustomPersistenceState(): CustomLibraryPersistenceState {
  return { failures: {} };
}

/**
 * Pure reducer updating persistence failure tracking for ONE library.
 * - On `result.ok === true`: clears ONLY `result.library`, keeping any concurrent failures
 *   in other libraries intact until those libraries individually succeed (#65).
 * - On `result.ok === false`: records/updates ONLY `result.library` and increments `attemptCount`.
 */
export function recordCustomPersistenceOutcome(
  state: CustomLibraryPersistenceState,
  result: CustomLibraryPersistResult,
  operation: CustomLibraryPersistOperation = 'save',
  nowUtc = new Date().toISOString()
): CustomLibraryPersistenceState {
  if (result.ok === true) {
    if (!(result.library in state.failures)) {
      return state;
    }
    const nextFailures: Partial<Record<CustomLibraryKind, CustomLibraryPendingFailure>> = {
      ...state.failures,
    };
    delete nextFailures[result.library];
    return { failures: nextFailures };
  }

  const prev = state.failures[result.library];
  return {
    failures: {
      ...state.failures,
      [result.library]: {
        library: result.library,
        errorKind: result.errorKind,
        message: result.message,
        retryable: result.retryable,
        failedAtUtc: nowUtc,
        operation,
        attemptCount: (prev?.attemptCount ?? 0) + 1,
        storageKey: result.storageKey,
      },
    },
  };
}

export function hasUnsavedCustomLibraryFailures(state: CustomLibraryPersistenceState): boolean {
  return CUSTOM_LIBRARY_KINDS.some((lib) => state.failures[lib] !== undefined);
}

export function isCustomLibrarySessionOnly(
  state: CustomLibraryPersistenceState,
  library: CustomLibraryKind
): boolean {
  return state.failures[library] !== undefined;
}

export function getFailedCustomLibraries(
  state: CustomLibraryPersistenceState
): readonly CustomLibraryPendingFailure[] {
  const out: CustomLibraryPendingFailure[] = [];
  for (const lib of CUSTOM_LIBRARY_KINDS) {
    const entry = state.failures[lib];
    if (entry) out.push(entry);
  }
  return out;
}

export interface RetrySingleLibraryResult {
  readonly result: CustomLibraryPersistResult;
  readonly nextState: CustomLibraryPersistenceState;
}

/**
 * Retries persisting a single library's current in-memory store to browser storage without
 * mutating or duplicating any stored revision. Clears that library's warning strictly on `ok: true`.
 */
export function retryCustomLibraryPersist(
  library: CustomLibraryKind,
  store:
    | CustomAnodeLibraryStore
    | CustomCathodeLibraryStore
    | CustomMembraneLibraryStore,
  state: CustomLibraryPersistenceState,
  storageOverride?: StorageLike | null,
  nowUtc = new Date().toISOString()
): RetrySingleLibraryResult {
  const result = persistCustomLibraryPayload(
    library,
    CUSTOM_LIBRARY_STORAGE_KEYS[library],
    store,
    storageOverride,
    nowUtc
  );
  const nextState = recordCustomPersistenceOutcome(state, result, 'retry', nowUtc);
  return { result, nextState };
}

export interface RetryAllLibrariesResult {
  readonly results: readonly CustomLibraryPersistResult[];
  readonly nextState: CustomLibraryPersistenceState;
  readonly allSucceeded: boolean;
}

/**
 * Retries persisting every currently failed library in deterministic order (`anode`, `cathode`,
 * `membrane`). Each library's failure badge clears ONLY if its own retry write succeeds.
 */
export function retryAllFailedCustomLibraries(
  stores: CustomLibraryStoresBundle,
  state: CustomLibraryPersistenceState,
  storageOverride?: StorageLike | null,
  nowUtc = new Date().toISOString()
): RetryAllLibrariesResult {
  const failed = getFailedCustomLibraries(state);
  let nextState = state;
  const results: CustomLibraryPersistResult[] = [];
  for (const entry of failed) {
    const store = stores[entry.library];
    const step = retryCustomLibraryPersist(entry.library, store, nextState, storageOverride, nowUtc);
    results.push(step.result);
    nextState = step.nextState;
  }
  return {
    results,
    nextState,
    allSucceeded: !hasUnsavedCustomLibraryFailures(nextState),
  };
}

export interface CustomLibraryRecoveryExport {
  readonly library: CustomLibraryKind;
  readonly filename: string;
  readonly mimeType: 'application/json';
  readonly content: string;
  readonly revisionCount: number;
}

/**
 * Builds a validated, lossless JSON recovery export for unsaved session-only edits in a given
 * library, using the exact schema accepted by `importCustomAnodesJson`,
 * `parseImportedCustomCathodeJson`, and `parseImportedCustomMembraneJson`.
 */
export function buildCustomLibraryRecoveryExport(
  library: CustomLibraryKind,
  stores: Pick<CustomLibraryStoresBundle, 'anode'> | Pick<CustomLibraryStoresBundle, 'cathode'> | Pick<CustomLibraryStoresBundle, 'membrane'> | CustomLibraryStoresBundle,
  exportedAtUtc = new Date().toISOString()
): CustomLibraryRecoveryExport {
  const dateStamp = exportedAtUtc.slice(0, 10);

  if (library === 'anode') {
    const anodeStore = (stores as CustomLibraryStoresBundle).anode;
    const revisions: CustomAnodeProfileRevision[] = [];
    for (const hist of Object.values(anodeStore.profiles)) {
      for (const rev of hist.revisions) {
        revisions.push(
          rev.archived === hist.archived ? rev : { ...rev, archived: hist.archived }
        );
      }
    }
    const payload = {
      exportType: 'mfc-lab-custom-anode-library' as const,
      schemaVersion: anodeStore.schemaVersion,
      exportedAtUtc,
      profiles: revisions,
    };
    return {
      library: 'anode',
      filename: `mfc-lab-custom-anodes-recovery-${dateStamp}.json`,
      mimeType: 'application/json',
      content: JSON.stringify(payload, null, 2),
      revisionCount: revisions.length,
    };
  }

  if (library === 'cathode') {
    const cathodeStore = (stores as CustomLibraryStoresBundle).cathode;
    let revisionCount = 0;
    for (const list of Object.values(cathodeStore.profiles)) {
      revisionCount += list.length;
    }
    const payload = {
      schemaVersion: cathodeStore.schemaVersion,
      kind: 'mfc-lab-custom-cathodes' as const,
      privacyScope: 'local_only' as const,
      exportedAtUtc,
      profiles: cathodeStore.profiles,
    };
    return {
      library: 'cathode',
      filename: `mfc-lab-custom-cathodes-recovery-${dateStamp}.json`,
      mimeType: 'application/json',
      content: JSON.stringify(payload, null, 2),
      revisionCount,
    };
  }

  const membraneStore = (stores as CustomLibraryStoresBundle).membrane;
  let revisionCount = 0;
  for (const list of Object.values(membraneStore.profiles)) {
    revisionCount += list.length;
  }
  const payload = {
    schemaVersion: membraneStore.schemaVersion,
    kind: 'mfc-lab-custom-membranes' as const,
    privacyScope: 'local_only' as const,
    exportedAtUtc,
    profiles: membraneStore.profiles,
  };
  return {
    library: 'membrane',
    filename: `mfc-lab-custom-membranes-recovery-${dateStamp}.json`,
    mimeType: 'application/json',
    content: JSON.stringify(payload, null, 2),
    revisionCount,
  };
}

// ============================================================================
// Exact User-Entered Custom Material Display Name Helpers (Issue #64 B)
// ============================================================================

export type CustomMaterialIdentityLike =
  | Pick<CustomAnodeProfileRevision, 'name' | 'profileId' | 'revisionId' | 'revisionNumber' | 'contentHash'>
  | Pick<CustomCathodeProfileRevision, 'name' | 'profileId' | 'revisionId' | 'revisionNumber' | 'contentHash'>
  | Pick<CustomMembraneProfileRevision, 'name' | 'profileId' | 'revisionId' | 'revisionNumber' | 'contentHash'>;

/**
 * Returns the exact user-entered custom material display name for everyday UI selectors,
 * active badges, and comparisons (#64 B).
 *
 * Guarantees:
 * - Preserves exact capitalization, Polish diacritics (e.g. `"filc węglowy"`), and internal spacing.
 * - NEVER appends `(rev-...)`, `#contentHash`, arbitrary prefixes, or counts.
 * - Immutable `profileId`, `revisionId`, and `contentHash` remain untouched on the underlying
 *   profile object for storage, manifests, exports, and optional history/details views.
 */
export function formatCustomMaterialDisplayName(
  profileOrName: string | { readonly name: string }
): string {
  const raw = typeof profileOrName === 'string' ? profileOrName : profileOrName.name;
  return raw.trim();
}

export interface CustomMaterialRevisionDetail {
  readonly displayName: string;
  readonly profileId: string;
  readonly revisionId: string;
  readonly revisionNumber: number;
  readonly shortHash: string;
  readonly contentHash: string;
}

/**
 * Optional metadata extractor for expandable history/provenance/export details when technical
 * revision disambiguation is explicitly requested — kept strictly separate from everyday display name.
 */
export function formatCustomMaterialRevisionDetail(
  profile: CustomMaterialIdentityLike
): CustomMaterialRevisionDetail {
  return {
    displayName: formatCustomMaterialDisplayName(profile),
    profileId: profile.profileId,
    revisionId: profile.revisionId,
    revisionNumber: profile.revisionNumber,
    shortHash: profile.contentHash.slice(0, 8),
    contentHash: profile.contentHash,
  };
}
