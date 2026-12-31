import {
  getFailedCustomLibraries,
  type CustomLibraryKind,
  type CustomLibraryPersistenceState,
  type CustomLibraryPersistResult,
} from '../../data/catalogs/customPersistence.ts';
import type { TranslationDictionary } from '../../i18n/types.ts';

export interface CustomPersistenceBannerProps {
  readonly persistenceState: CustomLibraryPersistenceState;
  /** Optional subset of libraries to display (defaults to all failed libraries). */
  readonly libraries?: readonly CustomLibraryKind[];
  readonly onRetry: (library: CustomLibraryKind) => CustomLibraryPersistResult;
  readonly onExportRecovery: (library: CustomLibraryKind) => void;
  readonly t: TranslationDictionary;
}

/**
 * Surfaces independent, non-destructive session-only persistence warnings for custom
 * anode, cathode, and separator/membrane libraries (Issue #65).
 *
 * - Never conflates failures across libraries: simultaneous failures stay visible
 *   independently until each specific library succeeds on retry.
 * - Provides 1-click JSON recovery export and retry-save actions without losing
 *   in-memory edits.
 */
export function CustomPersistenceBanner({
  persistenceState,
  libraries,
  onRetry,
  onExportRecovery,
  t,
}: CustomPersistenceBannerProps) {
  const cp = t.parameters.customPersistence;
  const failed = getFailedCustomLibraries(persistenceState).filter(
    (entry) => !libraries || libraries.includes(entry.library)
  );

  if (failed.length === 0) return null;

  return (
    <div className="custom-persist-stack" data-testid="custom-persistence-banner-stack">
      {failed.map((entry) => {
        const errorKind = entry.errorKind ?? 'unknown';
        return (
          <div
            key={entry.library}
            className="custom-persist-banner"
            role="alert"
            data-testid={`custom-persistence-warning-${entry.library}`}
            data-library={entry.library}
            data-error-kind={errorKind}
          >
            <div className="custom-persist-banner-head">
              <span className="prov-status-badge prov-status-illustrative">
                {cp.sessionOnlyBadge}
              </span>
              <strong>{cp.libraries[entry.library]}</strong>
            </div>
            <p className="custom-persist-banner-body">
              {cp.bannerTitle}. {cp.errorKinds[errorKind]}
            </p>
            <div className="custom-persist-banner-actions">
              <button
                type="button"
                className="btn-small"
                data-testid={`custom-persistence-export-${entry.library}`}
                onClick={() => onExportRecovery(entry.library)}
              >
                {cp.exportJsonBtn}
              </button>
              <button
                type="button"
                className="btn-small"
                data-testid={`custom-persistence-retry-${entry.library}`}
                onClick={() => onRetry(entry.library)}
              >
                {cp.retrySaveBtn}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
