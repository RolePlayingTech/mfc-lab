import { memo } from 'react';
import type { CorpusRange } from '../../data/catalogs/corpusRanges.ts';
import { formatCompactLocaleNumber } from '../../i18n/format.ts';
import type { Locale } from '../../i18n/types.ts';

interface CorpusRangeHintProps {
  range: CorpusRange;
  onSnapMedian: () => void;
  snapLabel: string;
  disabled?: boolean;
  locale?: Locale;
}

export const CorpusRangeHint = memo(function CorpusRangeHint({
  range,
  onSnapMedian,
  snapLabel,
  disabled = false,
  locale = 'en',
}: CorpusRangeHintProps) {
  return (
    <div className="corpus-hint-row">
      <span className="corpus-hint-text">
        p10–p90: {formatCompactLocaleNumber(range.p10, locale)}–
        {formatCompactLocaleNumber(range.p90, locale)} {range.unit} (med{' '}
        {formatCompactLocaleNumber(range.p50, locale)}
        {range.n > 0 ? `, n=${range.n}` : ''})
      </span>
      <button type="button" className="btn-snap" onClick={onSnapMedian} disabled={disabled}>
        {snapLabel}
      </button>
    </div>
  );
});
