import { useCallback, useState } from 'react';
import type { Locale } from '../../i18n/types.ts';
import { DOCS_I18N } from './docsI18n.ts';
import type { DocProvenanceClass, DocVerificationClass } from './docTypes.ts';

export function ProvenanceBadge({
  status,
  locale,
}: {
  readonly status: DocProvenanceClass;
  readonly locale: Locale;
}) {
  const dt = DOCS_I18N[locale];
  return (
    <span
      className={`docs-badge docs-badge-prov docs-prov-${status}`}
      title={dt.provenanceDescriptions[status]}
      data-provenance={status}
    >
      {dt.provenanceLabels[status]}
    </span>
  );
}

export function VerificationBadge({
  status,
  locale,
}: {
  readonly status: DocVerificationClass;
  readonly locale: Locale;
}) {
  const dt = DOCS_I18N[locale];
  return (
    <span
      className={`docs-badge docs-badge-verif docs-verif-${status}`}
      title={dt.verificationDescriptions[status]}
      data-verification={status}
    >
      {dt.verificationLabels[status]}
    </span>
  );
}

export function AnchorPermalinkButton({
  anchorId,
  locale,
  onNavigateAnchor,
}: {
  readonly anchorId: string;
  readonly locale: Locale;
  readonly onNavigateAnchor?: (anchorId: string) => void;
}) {
  const dt = DOCS_I18N[locale];
  const [copied, setCopied] = useState(false);

  const handleClick = useCallback(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set('mode', 'docs');
    url.hash = anchorId;
    const href = url.toString();
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    onNavigateAnchor?.(anchorId);
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(href).catch(() => {});
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }, [anchorId, onNavigateAnchor]);

  return (
    <button
      type="button"
      className={`docs-anchor-btn${copied ? ' is-copied' : ''}`}
      onClick={handleClick}
      aria-label={`${dt.copyLinkLabel}: #${anchorId}`}
      title={`#${anchorId}`}
    >
      {copied ? dt.copyLinkCopied : '#'}
    </button>
  );
}
