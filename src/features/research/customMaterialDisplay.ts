import type { Locale } from '../../i18n/types.ts';

/**
 * Returns the exact user-entered custom material name for everyday selectors,
 * active badges, and comparisons — never appending `(rev-1-...)`, hashes, counts,
 * prefixes, or arbitrary casing transformations (Issue #64 Part B).
 *
 * Immutable identity (`profileId`, `revisionId`, `revisionNumber`, `contentHash`)
 * remains preserved underneath and inspectable via optional details, revision
 * history, saved runs, and exports.
 */
export function formatCustomMaterialDisplayName(name: string): string {
  return name;
}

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
