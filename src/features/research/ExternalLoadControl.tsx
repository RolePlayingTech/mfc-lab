import { useState } from 'react';
import { CORPUS_RANGES } from '../../data/catalogs/corpusRanges.ts';
import { formatFixedLocale } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import {
  EXTERNAL_LOAD_MAX_OHM,
  EXTERNAL_LOAD_MIN_OHM,
  EXTERNAL_LOAD_STANDARD_PRESETS_OHM,
} from '../../simulation/engine.ts';
import { CorpusRangeHint } from './CorpusRangeHint.tsx';

const QUICK_DECADE_PRESETS_OHM: readonly number[] = EXTERNAL_LOAD_STANDARD_PRESETS_OHM.filter(
  (ohm) =>
    ohm === 10 ||
    ohm === 100 ||
    ohm === 1000 ||
    ohm === 10_000 ||
    ohm === 100_000 ||
    ohm === 1_000_000
);

export const EXTERNAL_LOAD_LOG_MIN = Math.log10(EXTERNAL_LOAD_MIN_OHM);
export const EXTERNAL_LOAD_LOG_MAX = Math.log10(EXTERNAL_LOAD_MAX_OHM);

/**
 * Formats an electrical resistance value across Ω, kΩ, and MΩ with locale-aware
 * decimals (e.g., `150 Ω`, `1 kΩ`, `10 kΩ`, `1 MΩ`, `28,4 Ω` in PL).
 */
export function formatResistanceLabel(
  rOhm: number | null | undefined,
  ohmUnit: string,
  locale: Locale
): string {
  if (rOhm === undefined || rOhm === null || Number.isNaN(rOhm)) return '—';
  if (!Number.isFinite(rOhm)) return `∞ ${ohmUnit}`;
  const abs = Math.abs(rOhm);
  if (abs >= 1_000_000) {
    const val = rOhm / 1_000_000;
    const isWhole = Math.abs(val - Math.round(val)) < 1e-3;
    return `${formatFixedLocale(val, isWhole ? 0 : 2, locale)} M${ohmUnit}`;
  }
  if (abs >= 1_000) {
    const val = rOhm / 1_000;
    const isWhole = Math.abs(val - Math.round(val)) < 1e-3;
    return `${formatFixedLocale(val, isWhole ? 0 : val >= 100 ? 0 : 1, locale)} k${ohmUnit}`;
  }
  const isWhole = Math.abs(rOhm - Math.round(rOhm)) < 1e-3;
  return `${formatFixedLocale(rOhm, isWhole || abs >= 100 ? 0 : 1, locale)} ${ohmUnit}`;
}

export function resistanceToLogSliderValue(rOhm: number): number {
  const clamped = Math.min(
    EXTERNAL_LOAD_MAX_OHM,
    Math.max(EXTERNAL_LOAD_MIN_OHM, Number.isFinite(rOhm) ? rOhm : 150)
  );
  return Math.log10(clamped);
}

export function logSliderValueToResistance(logVal: number): number {
  const raw = Math.pow(10, Math.min(EXTERNAL_LOAD_LOG_MAX, Math.max(EXTERNAL_LOAD_LOG_MIN, logVal)));
  let rounded: number;
  if (raw < 10) {
    rounded = Math.round(raw * 10) / 10;
  } else if (raw < 1000) {
    rounded = Math.round(raw);
  } else {
    rounded = Math.round(Number(raw.toPrecision(3)));
  }
  return Math.min(EXTERNAL_LOAD_MAX_OHM, Math.max(EXTERNAL_LOAD_MIN_OHM, rounded));
}

export interface ExternalLoadControlProps {
  readonly externalResistanceOhm: number;
  readonly lastFiniteResistanceOhm: number;
  readonly isOpenCircuit: boolean;
  readonly isL0: boolean;
  readonly deriveInternalResistance: boolean;
  readonly ohmicResistanceOhm: number;
  readonly onChangeResistance: (nextOhm: number) => void;
  readonly onToggleOpenCircuit: () => void;
  readonly t: TranslationDictionary;
  readonly locale: Locale;
}

/**
 * Wide-range logarithmic (1 Ω – 1 MΩ) external load control with exact numeric entry,
 * standard decade presets, explicit Open Circuit (OCV) toggle, and automatic ohmic
 * internal resistance readout (Issue #62).
 */
export function ExternalLoadControl({
  externalResistanceOhm,
  lastFiniteResistanceOhm,
  isOpenCircuit,
  isL0,
  deriveInternalResistance,
  ohmicResistanceOhm,
  onChangeResistance,
  onToggleOpenCircuit,
  t,
  locale,
}: ExternalLoadControlProps) {
  const elc = t.parameters.externalLoadControls;
  const activeFiniteOhm = isOpenCircuit ? lastFiniteResistanceOhm : externalResistanceOhm;
  const [editingDraft, setEditingDraft] = useState<string | null>(null);
  const numericDraft = editingDraft ?? String(Math.round(activeFiniteOhm * 10) / 10);

  const sliderVal = resistanceToLogSliderValue(activeFiniteOhm);
  const activeLabel = isOpenCircuit
    ? t.parameters.openCircuitToggle
    : formatResistanceLabel(externalResistanceOhm, t.units.ohms, locale);

  const handleNumericChange = (raw: string) => {
    setEditingDraft(raw);
    const parsed = Number(raw.trim().replace(',', '.'));
    if (
      Number.isFinite(parsed) &&
      parsed >= EXTERNAL_LOAD_MIN_OHM &&
      parsed <= EXTERNAL_LOAD_MAX_OHM
    ) {
      onChangeResistance(parsed);
    }
  };

  const handleNumericBlur = () => {
    const raw = editingDraft ?? numericDraft;
    const parsed = Number(raw.trim().replace(',', '.'));
    if (Number.isFinite(parsed)) {
      const clamped = Math.min(EXTERNAL_LOAD_MAX_OHM, Math.max(EXTERNAL_LOAD_MIN_OHM, parsed));
      if (clamped !== externalResistanceOhm || isOpenCircuit) {
        onChangeResistance(clamped);
      }
    }
    setEditingDraft(null);
  };

  return (
    <div className="slider-field external-load-field" data-testid="external-load-control">
      <div className="slider-header">
        <span>{t.parameters.externalResistance}</span>
        <div className="header-right-inline">
          <strong data-testid="r-ext-value-readout">{activeLabel}</strong>
          <button
            type="button"
            className={`btn-snap ocv-toggle ${isOpenCircuit ? 'active' : ''}`}
            data-testid="r-ext-ocv-toggle"
            aria-pressed={isOpenCircuit}
            onClick={onToggleOpenCircuit}
          >
            {t.parameters.openCircuitToggle}
          </button>
        </div>
      </div>

      <div className="slider-numeric-row">
        <input
          type="range"
          aria-label={t.parameters.externalResistance}
          aria-valuetext={activeLabel}
          data-testid="r-ext-slider"
          min={EXTERNAL_LOAD_LOG_MIN}
          max={EXTERNAL_LOAD_LOG_MAX}
          step={0.01}
          disabled={isOpenCircuit}
          value={sliderVal}
          onChange={(e) => {
            const nextResistance = logSliderValueToResistance(Number(e.target.value));
            onChangeResistance(nextResistance);
          }}
        />
        <div className="compact-num-wrap">
          <input
            type="number"
            className="compact-num-input"
            aria-label={elc.exactInputLabel}
            data-testid="r-ext-input"
            min={EXTERNAL_LOAD_MIN_OHM}
            max={EXTERNAL_LOAD_MAX_OHM}
            step="any"
            disabled={isOpenCircuit}
            value={numericDraft}
            onFocus={() => setEditingDraft(String(Math.round(activeFiniteOhm * 10) / 10))}
            onBlur={handleNumericBlur}
            onChange={(e) => handleNumericChange(e.target.value)}
          />
          <span className="compact-num-unit" aria-hidden="true">
            {t.units.ohms}
          </span>
        </div>
      </div>

      <div
        className="load-presets-row"
        role="group"
        aria-label={elc.presetsGroupAria}
        data-testid="r-ext-presets"
      >
        {QUICK_DECADE_PRESETS_OHM.map((preset) => {
          const isActive =
            !isOpenCircuit && Math.abs(externalResistanceOhm - preset) / preset < 1e-3;
          return (
            <button
              key={preset}
              type="button"
              className={`btn-snap load-preset-btn ${isActive ? 'active' : ''}`}
              data-testid={`r-ext-preset-${preset}`}
              aria-pressed={isActive}
              onClick={() => onChangeResistance(preset)}
            >
              {formatResistanceLabel(preset, t.units.ohms, locale)}
            </button>
          );
        })}
      </div>

      <div className="auto-ohmic-summary" data-testid="auto-internal-resistance-summary">
        <span className="prov-chip">
          {!isL0 && deriveInternalResistance
            ? elc.autoOhmicSummaryPrefix
            : elc.autoOhmicManualPrefix}
          :{' '}
          <strong>{formatResistanceLabel(ohmicResistanceOhm, t.units.ohms, locale)}</strong>
        </span>
        <span className="muted">{elc.logRangeNote}</span>
      </div>

      <CorpusRangeHint
        range={CORPUS_RANGES.externalResistanceOhm}
        snapLabel={t.parameters.snapMedian}
        locale={locale}
        onSnapMedian={() => onChangeResistance(CORPUS_RANGES.externalResistanceOhm.p50)}
      />
    </div>
  );
}
