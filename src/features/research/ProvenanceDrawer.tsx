import type { ProvenancedQuantity } from '../../data/catalogs/provenance.ts';
import { CATALOG_SCHEMA_VERSION } from '../../data/catalogs/materials.ts';
import { formatCompactLocaleNumber } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';

/** Shared collapsible provenance inspector for catalogue quantities (value, range, status, basis). */
export function formatCompactNumber(v: number, locale: Locale = 'en'): string {
  return formatCompactLocaleNumber(v, locale);
}

export interface ProvenanceRowItem {
  readonly key: string;
  readonly label: string;
  readonly quantity: ProvenancedQuantity;
  readonly extraNote?: string;
}

interface ProvenanceDrawerProps {
  testId: string;
  t: TranslationDictionary;
  locale?: Locale;
  badgeText?: string;
  metaItems?: readonly { label: string; value: string }[];
  rows: readonly ProvenanceRowItem[];
  footerSource: string;
  footerLicense: string;
  footnote?: string;
}

export function ProvenanceDrawer({
  testId,
  t,
  locale = 'en',
  badgeText,
  metaItems,
  rows,
  footerSource,
  footerLicense,
  footnote,
}: ProvenanceDrawerProps) {
  const pi = t.research.provenanceInspector;
  return (
    <details className="provenance-drawer" data-testid={testId}>
      <summary className="provenance-summary">
        <span className="provenance-summary-title">{pi.toggleLabel}</span>
        <span className="provenance-summary-badges">
          {badgeText && <span className="prov-chip">{badgeText}</span>}
          <span className="prov-chip">
            {pi.schemaBadgePrefix} v{CATALOG_SCHEMA_VERSION}
          </span>
        </span>
      </summary>
      <div className="provenance-body">
        {metaItems && metaItems.length > 0 && (
          <div className="provenance-meta-grid">
            {metaItems.map((item) => (
              <div className="provenance-meta-item" key={item.label}>
                <span className="prov-meta-label">{item.label}:</span>{' '}
                <span className="prov-meta-val">{item.value}</span>
              </div>
            ))}
          </div>
        )}
        <div className="provenance-rows">
          {rows.map(({ key, label, quantity, extraNote }) => {
            const isUnknown = quantity.status === 'unknown' || quantity.value === null;
            const unitSuffix = quantity.unit === '1' ? '[-]' : quantity.unit;
            const valueDisplay = isUnknown
              ? pi.unknownValue
              : `${formatCompactNumber(quantity.value!, locale)} ${unitSuffix}`;
            const rangeDisplay =
              quantity.range !== undefined
                ? `[${formatCompactNumber(quantity.range[0], locale)}–${formatCompactNumber(quantity.range[1], locale)}]`
                : null;
            const isInfoOnly = !quantity.contextOnly && quantity.basis === 'BET_N2';
            return (
              <div className="provenance-row" key={key} data-prov-key={key}>
                <div className="provenance-row-top">
                  <span className="prov-prop-name">{label}</span>
                  <span
                    className={`prov-status-badge prov-status-${quantity.status}`}
                    data-prov-status={quantity.status}
                  >
                    {pi.statuses[quantity.status]}
                  </span>
                </div>
                <div className="provenance-row-val">
                  <strong className={isUnknown ? 'prov-val-unknown' : 'prov-val-num'}>
                    {valueDisplay}
                  </strong>
                  {rangeDisplay && <span className="prov-range">{rangeDisplay}</span>}
                  <span className="prov-basis-tag">{pi.bases[quantity.basis]}</span>
                  {quantity.contextOnly && (
                    <span className="prov-guard-tag prov-guard-context">{pi.contextOnlyTag}</span>
                  )}
                  {isInfoOnly && (
                    <span className="prov-guard-tag prov-guard-info">{pi.infoOnlyTag}</span>
                  )}
                </div>
                {extraNote && <div className="prov-extra-note">{extraNote}</div>}
              </div>
            );
          })}
        </div>
        {footnote && <div className="provenance-footnote">{footnote}</div>}
        <div className="provenance-footer">
          <span>
            <strong>{pi.sourceLabel}:</strong> {footerSource}
          </span>
          <span>
            <strong>{pi.licenseLabel}:</strong> {footerLicense}
          </span>
        </div>
      </div>
    </details>
  );
}
