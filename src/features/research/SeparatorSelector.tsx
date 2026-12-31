import {
  type CustomMembraneProfileRevision,
  isCustomMembraneId,
} from '../../data/catalogs/customComponents.ts';
import {
  MEMBRANE_MATERIALS,
  type MembraneMaterialRecord,
  resolveMembraneMaterial,
} from '../../data/catalogs/materials.ts';
import { formatLengthM, formatLocaleNumber } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import { resolveMembraneSeparator } from '../../simulation/engine.ts';
import type { SimulationConfig } from '../../simulation/types.ts';
import {
  formatCustomMaterialDisplayName,
  formatCustomRevisionMetadata,
} from './customMaterialDisplay.ts';
import { ProvenanceDrawer, type ProvenanceRowItem } from './ProvenanceDrawer.tsx';
import { localizeMembraneProvenanceNote } from './researchI18n.ts';

interface SeparatorSelectorProps {
  readonly config: SimulationConfig;
  readonly t: TranslationDictionary;
  readonly locale: Locale;
  readonly disabled: boolean;
  readonly onUpdate: (patch: Partial<SimulationConfig>) => void;
  readonly customMembranes?: readonly CustomMembraneProfileRevision[];
  readonly onOpenCustomMembrane?: () => void;
}

/** Slider resolution: 1 µm for dense membranes (< 1 mm), 0.1 mm for porous walls. */
function sliderStepM(rangeM: readonly [number, number]): number {
  return rangeM[1] < 1e-3 ? 1e-6 : 1e-4;
}

function optionsForTopology(config: SimulationConfig): readonly MembraneMaterialRecord[] {
  if (config.topology !== 'dual-chamber-hcell') return MEMBRANE_MATERIALS;
  // A two-chamber H-Cell without a separator is not physical; keep a legacy value visible only.
  return MEMBRANE_MATERIALS.filter(
    (m) => m.id !== 'membraneless' || config.membraneMaterialId === 'membraneless'
  );
}

/**
 * Catalogue-first separator / membrane selection with reference thickness, basis and — only
 * where the catalogue documents a thickness law — an adjustable thickness (Issue #23).
 */
export function SeparatorSelector({
  config,
  t,
  locale,
  disabled,
  onUpdate,
  customMembranes = [],
  onOpenCustomMembrane,
}: SeparatorSelectorProps) {
  const s = t.parameters.separator;
  const fields = t.research.provenanceInspector.fields;
  const membrane = resolveMembraneMaterial(config);
  const resolved = resolveMembraneSeparator(config);
  const scaling = membrane.thickness.scaling;
  const isHcell = config.topology === 'dual-chamber-hcell';
  const isCustomMembrane =
    isCustomMembraneId(config.membraneMaterialId) && Boolean(config.customMembraneProfile);

  const topologyNote = isHcell
    ? membrane.id === 'membraneless'
      ? s.hcellMembranelessWarning
      : s.hcellNote
    : membrane.id === 'membraneless'
      ? s.openElectrolyteNote
      : s.airCathodeNote;

  const rows: ProvenanceRowItem[] = [
    {
      key: 'areaSpecificResistanceOhmM2',
      label: fields.membraneAsr,
      quantity: membrane.areaSpecificResistanceOhmM2,
      extraNote: localizeMembraneProvenanceNote(
        membrane.id,
        'areaSpecificResistanceOhmM2',
        membrane.areaSpecificResistanceOhmM2.note,
        locale
      ),
    },
    {
      key: 'oxygenPermeabilityMPerS',
      label: fields.membranePermeability,
      quantity: membrane.oxygenPermeabilityMPerS,
      extraNote: localizeMembraneProvenanceNote(
        membrane.id,
        'oxygenPermeabilityMPerS',
        membrane.oxygenPermeabilityMPerS.note,
        locale
      ),
    },
    {
      key: 'referenceThicknessM',
      label: fields.membraneThickness,
      quantity: membrane.thickness.reference,
      extraNote: localizeMembraneProvenanceNote(
        membrane.id,
        'referenceThicknessM',
        membrane.thickness.reference.note,
        locale
      ),
    },
    ...(scaling
      ? [
          {
            key: 'thicknessIndependentAsrFraction',
            label: fields.membraneFixedAsrFraction,
            quantity: scaling.thicknessIndependentAsrFraction,
            extraNote: localizeMembraneProvenanceNote(
              membrane.id,
              'thicknessIndependentAsrFraction',
              [scaling.thicknessIndependentAsrFraction.note, scaling.rangeBasis]
                .filter(Boolean)
                .join(' '),
              locale
            ),
          },
        ]
      : []),
  ];

  const handleMaterialChange = (membraneMaterialId: string) => {
    if (isCustomMembraneId(membraneMaterialId)) {
      const match =
        customMembranes.find((m) => m.profileId === membraneMaterialId) ??
        (config.customMembraneProfile?.profileId === membraneMaterialId
          ? config.customMembraneProfile
          : null);
      if (match) {
        onUpdate({
          membraneMaterialId: match.profileId,
          customMembraneProfile: match,
          membraneThicknessM: null,
        });
      }
      return;
    }
    // Thickness is material-specific: an explicit reset to the new catalogue reference (shown in
    // the UI) is safer than carrying a Nafion thickness onto a ceramic wall.
    onUpdate({ membraneMaterialId, customMembraneProfile: null, membraneThicknessM: null });
  };

  const hasCustomOptgroup = customMembranes.length > 0 || isCustomMembrane;

  return (
    <div className={`select-field separator-field ${disabled ? 'control-disabled' : ''}`} data-testid="separator-field">
      <div className="custom-mat-toggle-row">
        <label htmlFor="select-membrane-type">{t.parameters.membraneType}</label>
        {onOpenCustomMembrane && (
          <button
            type="button"
            className="btn-small custom-mat-toggle-btn"
            data-testid="open-custom-membrane-btn"
            aria-label={t.parameters.customMaterialActions.addCustomMembraneAria}
            onClick={onOpenCustomMembrane}
          >
            {t.parameters.customMaterialActions.addCustom}
          </button>
        )}
      </div>
      <select
        id="select-membrane-type"
        disabled={disabled}
        value={config.membraneMaterialId}
        onChange={(e) => handleMaterialChange(e.target.value)}
      >
        {hasCustomOptgroup && (
          <optgroup label={locale === 'pl' ? 'Własne membrany / separatory' : 'Custom membranes / separators'}>
            {customMembranes.map((rev) => (
              <option key={rev.profileId} value={rev.profileId}>
                {formatCustomMaterialDisplayName(rev.name)}
              </option>
            ))}
            {isCustomMembrane &&
              config.customMembraneProfile &&
              !customMembranes.some((r) => r.profileId === config.customMembraneProfile?.profileId) && (
                <option
                  key={config.customMembraneProfile.profileId}
                  value={config.customMembraneProfile.profileId}
                >
                  {formatCustomMaterialDisplayName(config.customMembraneProfile.name)}
                </option>
              )}
          </optgroup>
        )}
        <optgroup label={t.parameters.membraneType}>
          {optionsForTopology(config).map((m) => (
            <option key={m.id} value={m.id}>
              {locale === 'pl' ? m.namePl : m.name}
            </option>
          ))}
        </optgroup>
      </select>
      {isCustomMembrane && config.customMembraneProfile && (
        <div
          className="custom-mat-badges"
          style={{ marginTop: 5 }}
          data-testid="active-custom-membrane-badge"
          data-profile-id={config.customMembraneProfile.profileId}
          data-revision-id={config.customMembraneProfile.revisionId}
          data-revision-number={config.customMembraneProfile.revisionNumber}
          data-content-hash={config.customMembraneProfile.contentHash}
        >
          <span className="prov-status-badge prov-status-measured">
            {locale === 'pl' ? 'Własna membrana' : 'Custom separator'}
          </span>
          <details
            className="custom-rev-details"
            data-testid="active-custom-membrane-details"
          >
            <summary>{t.parameters.customMaterialActions.versionDetailsToggle}</summary>
            <span>{formatCustomRevisionMetadata(config.customMembraneProfile, locale)}</span>
          </details>
        </div>
      )}
      <small className="catalog-note" data-testid="separator-topology-note">
        {topologyNote}
      </small>

      {resolved.present && (
        <dl className="separator-facts" data-testid="separator-facts">
          <div>
            <dt>{s.referenceThickness}</dt>
            <dd data-testid="separator-reference-thickness">
              {resolved.referenceThicknessM !== null
                ? `${formatLengthM(resolved.referenceThicknessM, locale)} (${s.thicknessStates[membrane.thickness.state]})`
                : '—'}
            </dd>
          </div>
          <div>
            <dt>{s.asr25}</dt>
            <dd data-testid="separator-asr">
              {formatLocaleNumber(resolved.asr25COhmM2 * 1e4, locale, { maximumFractionDigits: 1 })} Ω·cm²
            </dd>
          </div>
          <div>
            <dt>{s.resistance}</dt>
            <dd data-testid="separator-resistance">
              {config.deriveInternalResistance
                ? `${formatLocaleNumber(resolved.resistanceOhm, locale, { maximumFractionDigits: 2 })} ${t.units.ohms}`
                : s.manualRintNote}
            </dd>
          </div>
          <div>
            <dt>{s.oxygenTransfer}</dt>
            <dd data-testid="separator-o2-transfer">
              {resolved.oxygenTransferMPerS !== null
                ? `${formatLocaleNumber(resolved.oxygenTransferMPerS * 1e6, locale, { maximumFractionDigits: 2 })} × 10⁻⁶ m/s`
                : '—'}
            </dd>
          </div>
        </dl>
      )}
      {resolved.present && resolved.conductionMechanism === 'porous_electrolyte' && (
        <small
          className="catalog-note separator-porous-note"
          data-testid="separator-porous-electrolyte-note"
        >
          {s.porousElectrolyteNote}
        </small>
      )}
      {resolved.present && (
        <small className="catalog-note separator-caveat" data-testid="separator-not-modelled-note">
          {s.notModelledNote}
        </small>
      )}

      {resolved.present && scaling && resolved.effectiveThicknessM !== null && (
        <div className={`slider-field ${disabled ? 'control-disabled' : ''}`}>
          <div className="slider-header">
            <span>{s.thicknessSlider}</span>
            <strong data-testid="separator-thickness-value">
              {formatLengthM(resolved.effectiveThicknessM, locale)}
            </strong>
          </div>
          <input
            type="range"
            aria-label={s.thicknessSlider}
            aria-valuetext={formatLengthM(resolved.effectiveThicknessM, locale)}
            data-testid="separator-thickness-slider"
            min={scaling.adjustableRangeM[0]}
            max={scaling.adjustableRangeM[1]}
            step={sliderStepM(scaling.adjustableRangeM)}
            disabled={disabled}
            value={resolved.effectiveThicknessM}
            onChange={(e) => onUpdate({ membraneThicknessM: Number(e.target.value) })}
          />
          <small className="catalog-note" data-testid="separator-adjustable-note">
            {s.adjustableNote
              .replace('{min}', formatLengthM(scaling.adjustableRangeM[0], locale))
              .replace('{max}', formatLengthM(scaling.adjustableRangeM[1], locale))}
          </small>
          {resolved.thicknessAdjusted && (
            <button
              type="button"
              className="link-button"
              data-testid="separator-thickness-reset"
              disabled={disabled}
              onClick={() => onUpdate({ membraneThicknessM: null })}
            >
              {s.resetThickness}
            </button>
          )}
        </div>
      )}
      {resolved.present && !scaling && (
        <small className="catalog-note" data-testid="separator-fixed-note">
          {s.fixedNote}
        </small>
      )}

      {resolved.present && (
        <ProvenanceDrawer
          testId="provenance-drawer-membrane"
          t={t}
          locale={locale}
          rows={rows}
          footerSource={membrane.reference}
          footerLicense={membrane.license}
          footnote={`${scaling ? `${s.thicknessLawNote} ` : ''}${s.schematicNote}`}
        />
      )}
    </div>
  );
}
