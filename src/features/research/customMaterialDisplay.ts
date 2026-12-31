import { formatCustomMaterialDisplayName } from '../../data/catalogs/customPersistence.ts';
import type { Locale } from '../../i18n/types.ts';

/**
 * Re-exported from the single canonical `#65` persistence contract so selectors,
 * active cards, saved runs, and comparisons all display exact user-entered names
 * with zero appended `(rev-1-...)` suffixes, hashes, or counts (#64 Part B).
 */
export { formatCustomMaterialDisplayName };

export interface CustomRevisionIdentityLike {
  readonly profileId: string;
  readonly revisionId: string;
  readonly revisionNumber: number;
  readonly contentHash: string;
}

/**
 * Concise immutable version summary strictly for optional expandable details,
 * revision history, and diagnostic disclosures — never appended to everyday labels.
 */
export function formatCustomRevisionMetadata(
  rev: CustomRevisionIdentityLike,
  locale: Locale
): string {
  const revPrefix = locale === 'pl' ? 'rew.' : 'rev';
  return `${revPrefix} ${rev.revisionNumber} · ${rev.revisionId} · #${rev.contentHash.slice(0, 6)}`;
}
