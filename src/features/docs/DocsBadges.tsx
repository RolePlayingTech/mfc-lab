import { useCallback, useEffect, useRef, useState } from 'react';
import type { Locale } from '../../i18n/types.ts';
import { DOCS_I18N } from './docsI18n.ts';
import type { DocProvenanceClass, DocVerificationClass } from './docTypes.ts';

const DEFAULT_CANONICAL_ORIGIN = 'https://mfc-lab.roleplayingtech.com';

/**
 * Builds a canonical locale-aware documentation anchor URL (`/docs/?lang=<locale>#<anchor>`).
 */
export function buildCanonicalDocsAnchorUrl(
  anchorId: string,
  locale: Locale,
  currentHref?: string
): string {
  let origin = DEFAULT_CANONICAL_ORIGIN;
  if (currentHref) {
    try {
      origin = new URL(currentHref).origin;
    } catch {
      origin = DEFAULT_CANONICAL_ORIGIN;
    }
  } else if (typeof window !== 'undefined' && window.location?.origin) {
    origin = window.location.origin;
  }
  const encodedAnchor = encodeURIComponent(anchorId);
  return `${origin}/docs/?lang=${locale}#${encodedAnchor}`;
}

/**
 * Attempts to write text to the system clipboard and honestly reports success (`true`)
 * or unavailability/rejection (`false`) — never fakes success on failure.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.writeText !== 'function'
  ) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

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
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const [manualHref, setManualHref] = useState<string>('');
  const mountedRef = useRef(true);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleClick = useCallback(() => {
    if (typeof window === 'undefined') return;
    const href = buildCanonicalDocsAnchorUrl(anchorId, locale, window.location.href);
    const parsed = new URL(href);
    window.history.replaceState(
      window.history.state,
      '',
      `${parsed.pathname}${parsed.search}${parsed.hash}`
    );
    onNavigateAnchor?.(anchorId);

    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    void copyTextToClipboard(href).then((ok) => {
      if (!mountedRef.current) return;
      if (ok) {
        setManualHref('');
        setCopyState('copied');
        timerRef.current = window.setTimeout(() => {
          if (mountedRef.current) setCopyState('idle');
        }, 1800);
      } else {
        setManualHref(href);
        setCopyState('manual');
      }
    });
  }, [anchorId, locale, onNavigateAnchor]);

  return (
    <span className="docs-permalink-wrap">
      <button
        type="button"
        className={`docs-anchor-btn${copyState === 'copied' ? ' is-copied' : ''}${copyState === 'manual' ? ' is-manual' : ''}`}
        onClick={handleClick}
        aria-label={`${dt.copyLinkLabel}: #${anchorId}`}
        title={`#${anchorId}`}
        data-copy-state={copyState}
      >
        {copyState === 'copied'
          ? dt.copyLinkCopied
          : copyState === 'manual'
            ? dt.copyLinkFailed
            : '#'}
      </button>
      {copyState === 'manual' && manualHref && (
        <input
          type="text"
          readOnly
          className="docs-permalink-fallback"
          value={manualHref}
          aria-label={dt.copyLinkManualHint}
          data-testid={`docs-permalink-fallback-${anchorId}`}
          onFocus={(e) => e.currentTarget.select()}
          onClick={(e) => e.currentTarget.select()}
        />
      )}
    </span>
  );
}
