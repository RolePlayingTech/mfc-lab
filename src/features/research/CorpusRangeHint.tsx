import { memo } from 'react';
import type { CorpusRange } from '../../data/catalogs/corpusRanges.ts';
import { formatCompactLocaleNumber } from '../../i18n/format.ts';
import { getDictionary } from '../../i18n/index.ts';
import type { Locale } from '../../i18n/types.ts';

interface CorpusRangeHintProps {
  range: CorpusRange;
  onSnapMedian: () => void;
  snapLabel: string;
  disabled?: boolean;
  locale?: Locale;
}

/**
 * Progressive-disclosure literature corpus reference (Issue #64 Part A).
 * Keeps technical p10–p90 / median / sample-size metadata collapsed behind a plain
 * expandable disclosure, explicitly clarifying that corpus percentiles are descriptive
 * literature statistics rather than physical bounds or model validation.
 */
export const CorpusRangeHint = memo(function CorpusRangeHint({
  range,
  onSnapMedian,
  snapLabel,
  disabled = false,
  locale = 'en',
}: CorpusRangeHintProps) {
  const copy = getDictionary(locale).parameters.corpusDisclosure;
  const medianText = `${formatCompactLocaleNumber(range.p50, locale)} ${range.unit}`;

  return (
    <details className="corpus-hint-drawer" data-testid="corpus-range-disclosure">
      <summary className="corpus-hint-summary">
        <span>{copy.summaryLabel}</span>
      </summary>
      <div className="corpus-hint-body">
        <div className="corpus-hint-row">
          <span className="corpus-hint-text">
            p10–p90: {formatCompactLocaleNumber(range.p10, locale)}–
            {formatCompactLocaleNumber(range.p90, locale)} {range.unit} ({copy.medianShort}{' '}
            {formatCompactLocaleNumber(range.p50, locale)}
            {range.n > 0 ? `, n=${range.n}` : ''})
          </span>
          <button type="button" className="btn-snap" onClick={onSnapMedian} disabled={disabled}>
            {snapLabel} ({medianText})
          </button>
        </div>
        <small className="corpus-hint-explanation" data-testid="corpus-range-explanation">
          {copy.explanation}
        </small>
      </div>
    </details>
  );
});
