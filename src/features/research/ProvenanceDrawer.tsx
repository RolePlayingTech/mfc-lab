import type { ProvenancedQuantity } from '../../data/catalogs/provenance.ts';
import { CATALOG_SCHEMA_VERSION } from '../../data/catalogs/materials.ts';
import type { TranslationDictionary } from '../../i18n/types.ts';

/** Shared collapsible provenance inspector for catalogue quantities (value, range, status, basis). */
export function formatCompactNumber(v: number): string {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  const abs = Math.abs(v);
  if (abs < 1e-2 || abs >= 1e5) return v.toExponential(2);
  if (abs >= 100) return v.toFixed(0);
  if (abs >= 10) return v.toFixed(1);
  return String(Number(v.toPrecision(3)));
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
              : `${formatCompactNumber(quantity.value!)} ${unitSuffix}`;
            const rangeDisplay =
              quantity.range !== undefined
                ? `[${formatCompactNumber(quantity.range[0])}–${formatCompactNumber(quantity.range[1])}]`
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
