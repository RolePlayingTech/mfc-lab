import {
  CUSTOM_ANODE_SOLVER_PARAM_KEYS,
  type CustomAnodeProfileRevision,
  type CustomParameterStatus,
} from '../../data/catalogs/customMaterials.ts';
import { formatFixedLocale } from '../../i18n/format.ts';
import type { Locale } from '../../i18n/types.ts';
import { serializeSimulationJson } from '../../simulation/serialization.ts';
import type {
  ControlledMatrixResult,
  Sweep1DResult,
  Sweep2DResult,
  SweepAxisId,
  SyncDualCompareResult,
} from '../../simulation/sweeps.ts';
import { ALL_SWEEP_PARAMETER_SPECS } from '../../simulation/sweeps.ts';
import {
  CURRENT_SCHEMA_VERSION,
  type MatchedMaterialCompareResult,
  type SimulationConfig,
  type SimulationSnapshot,
} from '../../simulation/types.ts';
import type { UncertaintyAnalysisResult } from '../../simulation/uncertainty.ts';

const BLOB_REVOKE_DELAY_MS = 2000;

export function triggerFileDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.click();
  // Defer revocation so Safari/WebKit finishes initiating the download before URL disposal
  globalThis.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, BLOB_REVOKE_DELAY_MS);
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Authoritative light-background publication ink palette (WCAG AA/AAA on #ffffff).
 * Used whenever publication SVGs are composited onto a light sheet so dark-mode
 * UI CSS variables (pale text / dark surfaces) never produce illegible exports.
 */
const PUBLICATION_LIGHT_PALETTE: Readonly<Record<string, string>> = {
  '--bg': '#ffffff',
  '--surface': '#ffffff',
  '--surface-elevated': '#f1f5f9',
  '--surface-subtle': '#f8fafc',
  '--border': '#cbd5e1',
  '--text': '#0f172a',
  '--muted': '#475569',
  '--accent': '#0f766e',
  '--accent-strong': '#115e59',
  '--on-accent': '#ffffff',
  '--accent-text': '#0f766e',
  '--accent-soft': 'rgba(15, 118, 110, 0.11)',
  '--chart-axis': '#94a3b8',
  '--warning-bg': '#fef3c7',
  '--warning-text': '#92400e',
  '--warning-border': '#fcd34d',
  '--danger-bg': '#fee2e2',
  '--danger-text': '#991b1b',
  '--success-bg': 'rgba(16, 185, 129, 0.12)',
  '--success-text': '#065f46',
  '--slot-a-bg': '#0f766e',
  '--slot-a-text': '#ffffff',
  '--slot-a-pill': '#0f766e',
  '--slot-b-bg': '#6d28d9',
  '--slot-b-text': '#ffffff',
  '--slot-b-pill': '#6d28d9',
  '--chart-blue': '#1d4ed8',
  '--chart-teal': '#0f766e',
  '--chart-amber': '#b45309',
  '--chart-orange': '#c2410c',
  '--chart-emerald': '#166534',
  '--chart-violet': '#6d28d9',
  '--chart-sky': '#0369a1',
  '--chart-magenta': '#be185d',
  '--chart-red': '#b91c1c',
};

function isLightHexColor(color: string): boolean {
  const hex = color.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(hex)) return true;
  const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luma >= 140;
}

function resolveCssVarColor(
  raw: string,
  rootStyles: CSSStyleDeclaration | null,
  preferLightPublicationPalette: boolean
): string {
  if (!raw || !raw.includes('var(')) return raw;
  return raw.replace(
    /var\(\s*(--[a-zA-Z0-9_-]+)(?:\s*,\s*([^)]+))?\s*\)/g,
    (_, name: string, fallback?: string) => {
      if (preferLightPublicationPalette && name in PUBLICATION_LIGHT_PALETTE) {
        return PUBLICATION_LIGHT_PALETTE[name];
      }
      const resolved = rootStyles?.getPropertyValue(name).trim();
      if (resolved && resolved.length > 0) return resolved;
      if (name in PUBLICATION_LIGHT_PALETTE) return PUBLICATION_LIGHT_PALETTE[name];
      const cleanedFallback = fallback?.trim();
      return cleanedFallback && cleanedFallback.length > 0 ? cleanedFallback : '#334155';
    }
  );
}

export interface PublicationSvgOptions {
  readonly title: string;
  readonly subtitle?: string;
  readonly provenanceFooter: string;
  readonly width?: number;
  readonly height?: number;
  readonly backgroundColor?: string;
}

/**
 * Serializes a rendered SVG chart element into a clean, standalone publication-ready SVG
 * with resolved theme colors, embedded typography rules, header title/subtitle, and
 * scientific provenance footer.
 */
export function buildPublicationSvg(
  svgElement: SVGSVGElement,
  options: PublicationSvgOptions
): string {
  const clone = svgElement.cloneNode(true) as SVGSVGElement;
  const bg = options.backgroundColor ?? '#ffffff';
  const useLightInkPalette = isLightHexColor(bg);
  const themedRoot =
    (svgElement.closest('.lab-shell') as HTMLElement | null) ??
    (typeof document !== 'undefined' ? document.documentElement : null);
  const isDarkUiRoot = themedRoot?.classList.contains('theme-dark') ?? false;
  const computed =
    typeof window !== 'undefined' && themedRoot && !(useLightInkPalette && isDarkUiRoot)
      ? window.getComputedStyle(themedRoot)
      : null;

  // Resolve all CSS custom properties in attributes & inline styles using publication-safe ink
  const colorAttrs = ['stroke', 'fill', 'stop-color', 'color'];
  const allNodes = [clone, ...Array.from(clone.querySelectorAll('*'))];
  for (const node of allNodes) {
    for (const attr of colorAttrs) {
      const val = node.getAttribute(attr);
      if (val && val.includes('var(')) {
        node.setAttribute(attr, resolveCssVarColor(val, computed, useLightInkPalette));
      }
    }
    const styleAttr = node.getAttribute('style');
    if (styleAttr && styleAttr.includes('var(')) {
      node.setAttribute('style', resolveCssVarColor(styleAttr, computed, useLightInkPalette));
    }
  }

  const vb = (clone.getAttribute('viewBox') ?? '0 0 420 220')
    .trim()
    .split(/\s+/)
    .map(Number);
  const innerW = Number.isFinite(vb[2]) && vb[2] > 0 ? vb[2] : 420;
  const innerH = Number.isFinite(vb[3]) && vb[3] > 0 ? vb[3] : 220;

  const padX = 20;
  const headerH = options.subtitle ? 44 : 28;
  const footerH = 26;
  const totalW = options.width ?? Math.max(460, Math.round(innerW + padX * 2));
  const scale = (totalW - padX * 2) / innerW;
  const scaledH = innerH * scale;
  const totalH = options.height ?? Math.round(headerH + scaledH + footerH + 12);

  const titleColor = useLightInkPalette ? '#0f172a' : '#f1f5f9';
  const mutedColor = useLightInkPalette ? '#475569' : '#94a3b8';
  const borderColor = useLightInkPalette ? '#e2e8f0' : '#334155';

  const innerContent = clone.innerHTML;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}" color="${titleColor}">
  <style>
    svg { color: ${titleColor}; }
    text { font-family: 'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif; }
  </style>
  <rect x="0" y="0" width="${totalW}" height="${totalH}" fill="${bg}" />
  <rect x="0.5" y="0.5" width="${totalW - 1}" height="${totalH - 1}" fill="none" stroke="${borderColor}" stroke-width="1" />
  <text x="${padX}" y="20" fill="${titleColor}" font-size="13" font-weight="700">${escapeXml(options.title)}</text>
  ${
    options.subtitle
      ? `<text x="${padX}" y="36" fill="${mutedColor}" font-size="10">${escapeXml(options.subtitle)}</text>`
      : ''
  }
  <g transform="translate(${padX}, ${headerH}) scale(${scale.toFixed(4)})">
    ${innerContent}
  </g>
  <line x1="${padX}" y1="${totalH - footerH}" x2="${totalW - padX}" y2="${totalH - footerH}" stroke="${borderColor}" stroke-width="1" />
  <text x="${padX}" y="${totalH - 9}" fill="${mutedColor}" font-size="9">${escapeXml(options.provenanceFooter)}</text>
</svg>`;
}

export function exportPublicationSvg(
  svgElement: SVGSVGElement | null,
  filename: string,
  options: PublicationSvgOptions
): boolean {
  if (!svgElement) return false;
  const svgString = buildPublicationSvg(svgElement, options);
  triggerFileDownload(filename, svgString, 'image/svg+xml;charset=utf-8');
  return true;
}

export function exportProvenanceJson(filename: string, payload: unknown): void {
  triggerFileDownload(filename, serializeSimulationJson(payload, 2), 'application/json;charset=utf-8');
}

function csvCell(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '';
  const str = typeof val === 'number' ? (Number.isFinite(val) ? String(val) : 'Infinity') : val;
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatSweep1DCsv(result: Sweep1DResult<SweepAxisId>): string {
  const spec = ALL_SWEEP_PARAMETER_SPECS[result.parameterId];
  const displayUnit = result.displayUnit || spec.displayUnit;
  const header = [
    `# MFC Lab 1D Parametric Sweep (${result.topology}, ${result.fidelity}, mode=${result.mode})`,
    [
      'index',
      `${result.parameterId}_${spec.canonicalUnit}`,
      `display_${displayUnit}`,
      'voltage_V',
      'current_A',
      'current_density_A_m2',
      'power_density_anode_mW_m2',
      'power_density_cathode_mW_m2',
      'volumetric_power_W_m3',
      'ce_percent',
      'ohmic_resistance_ohm',
      'ohmic_loss_mV',
      'peak_power_mW_m2',
      'optimal_resistance_ohm',
      'limiting_mechanism',
      'solver_status',
      'cumulative_energy_mWh',
      'cod_removal_percent',
      'stabilization_status',
      'stabilization_time_days',
    ].join(','),
  ];

  const rows = result.points.map((p) =>
    [
      p.index,
      p.paramValue.toExponential(6),
      p.displayValue.toFixed(4),
      p.voltageV.toFixed(6),
      p.currentA.toExponential(6),
      p.currentDensityApm2.toFixed(6),
      p.powerDensityMWPerM2.toFixed(4),
      p.cathodePowerDensityMWPerM2.toFixed(4),
      p.volumetricPowerDensityWPerM3.toFixed(4),
      p.cePercent.toFixed(3),
      p.ohmicResistanceOhm.toFixed(3),
      p.ohmicLossMv.toFixed(3),
      p.peakPowerMWPerM2 !== null ? p.peakPowerMWPerM2.toFixed(4) : '',
      p.optimalResistanceOhm !== null ? p.optimalResistanceOhm.toFixed(2) : '',
      p.limitingMechanism,
      p.solverStatus,
      p.cumulativeEnergyMWh !== null ? p.cumulativeEnergyMWh.toFixed(4) : '',
      p.codRemovalPercent !== null ? p.codRemovalPercent.toFixed(3) : '',
      p.stabilizationStatus ?? '',
      p.stabilizationTimeDays !== null ? p.stabilizationTimeDays.toFixed(2) : '',
    ]
      .map(csvCell)
      .join(',')
  );

  return [...header, ...rows].join('\n');
}

export function formatSweep2DCsv(result: Sweep2DResult<SweepAxisId, SweepAxisId>): string {
  const xSpec = ALL_SWEEP_PARAMETER_SPECS[result.xParam];
  const ySpec = ALL_SWEEP_PARAMETER_SPECS[result.yParam];
  const xDisplayUnit = result.xDisplayUnit || xSpec.displayUnit;
  const yDisplayUnit = result.yDisplayUnit || ySpec.displayUnit;
  const header = [
    `# MFC Lab 2D Heatmap Sweep (${result.topology}, ${result.fidelity}, metric=${result.metric})`,
    [
      'xi',
      'yi',
      `${result.xParam}_${xSpec.canonicalUnit}`,
      `x_display_${xDisplayUnit}`,
      `${result.yParam}_${ySpec.canonicalUnit}`,
      `y_display_${yDisplayUnit}`,
      `selected_${result.metric}`,
      'power_density_mW_m2',
      'peak_power_mW_m2',
      'voltage_V',
      'ce_percent',
      'ohmic_loss_mV',
      'solver_status',
    ].join(','),
  ];

  const rows = result.cells.map((c) =>
    [
      c.xi,
      c.yi,
      c.xValue.toExponential(6),
      c.xDisplay.toFixed(4),
      c.yValue.toExponential(6),
      c.yDisplay.toFixed(4),
      c.metricValue.toFixed(5),
      c.powerDensityMWPerM2.toFixed(4),
      c.peakPowerMWPerM2 !== null ? c.peakPowerMWPerM2.toFixed(4) : '',
      c.voltageV.toFixed(6),
      c.cePercent.toFixed(3),
      c.ohmicLossMv.toFixed(3),
      c.solverStatus,
    ]
      .map(csvCell)
      .join(',')
  );

  return [...header, ...rows].join('\n');
}

export function formatControlledMatrixCsv(result: ControlledMatrixResult): string {
  const header = [
    `# MFC Lab Controlled Batch Matrix (category=${result.category}, ${result.heldConstant.topology}, ${result.heldConstant.fidelity})`,
    `# ${result.controlledConditionsNotice}`,
    [
      'id',
      'name',
      'fixed_power_anode_mW_m2',
      'fixed_power_cathode_mW_m2',
      'volumetric_power_W_m3',
      'peak_power_mW_m2',
      'optimal_resistance_ohm',
      'load_match_fraction',
      'voltage_V',
      'current_density_A_m2',
      'ce_percent',
      'ohmic_resistance_ohm',
      'limiting_mechanism',
      'dynamic_energy_mWh',
      'dynamic_cod_removal_pct',
      'stabilization_status',
      'stabilization_days',
      'baseline_disclosure',
    ].join(','),
  ];

  const rows = result.rows.map((r) =>
    [
      r.id,
      r.name,
      r.fixedLoadPowerMWPerM2.toFixed(4),
      r.cathodePowerMWPerM2.toFixed(4),
      r.volumetricPowerWPerM3.toFixed(4),
      r.peakPowerMWPerM2.toFixed(4),
      r.optimalResistanceOhm !== null ? r.optimalResistanceOhm.toFixed(2) : '',
      r.loadMatchingFraction.toFixed(4),
      r.voltageV.toFixed(6),
      r.currentDensityApm2.toFixed(5),
      r.cePercent.toFixed(3),
      r.ohmicResistanceOhm.toFixed(3),
      r.limitingMechanism,
      r.dynamicEnergyMWh !== null ? r.dynamicEnergyMWh.toFixed(4) : '',
      r.dynamicCodRemovalPct !== null ? r.dynamicCodRemovalPct.toFixed(3) : '',
      r.stabilizationStatus ?? '',
      r.stabilizationTimeDays !== null ? r.stabilizationTimeDays.toFixed(2) : '',
      r.baselineDisclosure,
    ]
      .map(csvCell)
      .join(',')
  );

  return [...header, ...rows].join('\n');
}

export function formatUncertaintyCsv(result: UncertaintyAnalysisResult): string {
  const lines = [
    `# MFC Lab Sourced-Range Uncertainty Analysis (${result.topology}, ${result.fidelity}, N=${result.completedSamples}, seed=${result.seed})`,
    `# DISCLOSURE: ${result.disclosureEn}`,
    'section,parameter_or_metric,unit,p10_or_min,p50_or_rho_power,p90_or_max,baseline_or_rho_voltage,status_or_rho_ce,source',
    [
      'kpi',
      'power_density_anode',
      'mW/m2',
      result.kpis.powerDensityMWPerM2.p10.toFixed(4),
      result.kpis.powerDensityMWPerM2.p50.toFixed(4),
      result.kpis.powerDensityMWPerM2.p90.toFixed(4),
      result.kpis.powerDensityMWPerM2.baseline.toFixed(4),
      '',
      'LHS propagated',
    ].join(','),
    [
      'kpi',
      'voltage',
      'mV',
      result.kpis.voltageMv.p10.toFixed(3),
      result.kpis.voltageMv.p50.toFixed(3),
      result.kpis.voltageMv.p90.toFixed(3),
      result.kpis.voltageMv.baseline.toFixed(3),
      '',
      'LHS propagated',
    ].join(','),
    [
      'kpi',
      'coulombic_efficiency',
      '%',
      result.kpis.cePercent.p10.toFixed(3),
      result.kpis.cePercent.p50.toFixed(3),
      result.kpis.cePercent.p90.toFixed(3),
      result.kpis.cePercent.baseline.toFixed(3),
      '',
      'LHS propagated',
    ].join(','),
    ...result.spearmanSensitivity.map((s) =>
      [
        'spearman',
        s.parameterId,
        s.unit,
        s.range[0].toExponential(4),
        s.rhoPower.toFixed(4),
        s.range[1].toExponential(4),
        s.rhoVoltage.toFixed(4),
        s.rhoCe.toFixed(4),
        s.source,
      ]
        .map(csvCell)
        .join(',')
    ),
  ];
  return lines.join('\n');
}

export function formatSyncDualCompareCsv(result: SyncDualCompareResult): string {
  if (result.mode === 'dynamic') {
    const header = [
      `# MFC Lab Synchronized Dual Compare (dynamic, ${result.durationDays}d): A="${result.caseA.label}" vs B="${result.caseB.label}"`,
      'day,time_s,A_voltage_V,B_voltage_V,A_power_mW_m2,B_power_mW_m2,A_cod_mg_L,B_cod_mg_L,A_biofilm_um,B_biofilm_um,A_ce_pct,B_ce_pct,A_energy_mWh,B_energy_mWh',
    ];
    const len = Math.min(result.caseA.history.length, result.caseB.history.length);
    const rows: string[] = [];
    for (let i = 0; i < len; i++) {
      const a = result.caseA.history[i];
      const b = result.caseB.history[i];
      rows.push(
        [
          (a.timeS / 86400).toFixed(4),
          a.timeS.toFixed(1),
          a.voltageV.toFixed(5),
          b.voltageV.toFixed(5),
          (a.powerDensityWpm2 * 1000).toFixed(4),
          (b.powerDensityWpm2 * 1000).toFixed(4),
          (a.codKgPerM3 * 1000).toFixed(2),
          (b.codKgPerM3 * 1000).toFixed(2),
          a.biofilmThicknessUm.toFixed(2),
          b.biofilmThicknessUm.toFixed(2),
          (a.coulombicEfficiency * 100).toFixed(2),
          (b.coulombicEfficiency * 100).toFixed(2),
          ((a.cumulativeEnergyJ / 3600) * 1000).toFixed(4),
          ((b.cumulativeEnergyJ / 3600) * 1000).toFixed(4),
        ].join(',')
      );
    }
    return [...header, ...rows].join('\n');
  }

  const l2Lines: string[] = [];
  for (const [tag, c] of [
    ['A', result.caseA],
    ['B', result.caseB],
  ] as const) {
    if (c.config.fidelity === 'L2') {
      const lb = c.snapshot.outputs.lossBreakdown;
      l2Lines.push(
        `# L2_anode_overpotential_${tag}: anode_total_overpotential_V=${lb.anodeTotalOverpotentialV.toFixed(6)}, anode_bv_activation_loss_V=${lb.anodeBvActivationLossV.toFixed(6)}, anode_porous_matrix_ohmic_loss_V=${lb.anodePorousMatrixOhmicLossV.toFixed(6)}, anode_porous_ionic_loss_V=${lb.anodePorousIonicLossV.toFixed(6)}, anode_pore_concentration_loss_V=${lb.anodePoreConcentrationLossV.toFixed(6)}`
      );
    }
  }

  const header = [
    `# MFC Lab Synchronized Dual Compare (reference polarization): A="${result.caseA.label}" vs B="${result.caseB.label}"`,
    ...l2Lines,
    'case,external_resistance_ohm,current_density_A_m2,voltage_V,power_density_mW_m2,ohmic_loss_V,cathode_act_V,anode_act_V,conc_loss_V',
  ];
  const rows = [
    ...result.caseA.polarization.map((p) =>
      [
        'A',
        csvCell(p.externalResistanceOhm),
        p.currentDensityApm2.toFixed(6),
        p.voltageV.toFixed(6),
        (p.powerDensityWpm2 * 1000).toFixed(4),
        p.ohmicLossV.toFixed(6),
        p.cathodeActivationLossV.toFixed(6),
        p.anodeActivationLossV.toFixed(6),
        p.concentrationLossV.toFixed(6),
      ].join(',')
    ),
    ...result.caseB.polarization.map((p) =>
      [
        'B',
        csvCell(p.externalResistanceOhm),
        p.currentDensityApm2.toFixed(6),
        p.voltageV.toFixed(6),
        (p.powerDensityWpm2 * 1000).toFixed(4),
        p.ohmicLossV.toFixed(6),
        p.cathodeActivationLossV.toFixed(6),
        p.anodeActivationLossV.toFixed(6),
        p.concentrationLossV.toFixed(6),
      ].join(',')
    ),
  ];
  return [...header, ...rows].join('\n');
}

export interface CustomMaterialCompareSvgMetaOptions {
  readonly locale?: Locale;
  readonly targetCustomRev?: CustomAnodeProfileRevision | null;
  readonly width?: number;
  readonly height?: number;
  readonly backgroundColor?: string;
}

function summarizeCustomRevisionStatusCounts(
  rev: CustomAnodeProfileRevision,
  locale: Locale
): string {
  const counts: Record<CustomParameterStatus, number> = {
    measured: 0,
    fitted: 0,
    assumed: 0,
    illustrative: 0,
    unknown: 0,
  };
  for (const key of CUSTOM_ANODE_SOLVER_PARAM_KEYS) {
    counts[rev.solverParameters[key].status] += 1;
  }
  const labels: Record<CustomParameterStatus, string> =
    locale === 'pl'
      ? {
          measured: 'zmierzone',
          fitted: 'dopasowane',
          assumed: 'założone',
          illustrative: 'poglądowe',
          unknown: 'nieznane',
        }
      : {
          measured: 'measured',
          fitted: 'fitted',
          assumed: 'assumed',
          illustrative: 'illustrative',
          unknown: 'unknown',
        };
  const parts = (Object.keys(counts) as CustomParameterStatus[])
    .filter((k) => counts[k] > 0)
    .map((k) => `${labels[k]}:${counts[k]}`);
  return parts.join('/');
}

/**
 * Builds publication-ready SVG title, matched-condition subtitle, and immutable custom-anode
 * revision/provenance/status footer metadata for Issue #45 Slice 2 SVG plot export.
 */
export function buildCustomMaterialCompareSvgOptions(
  result: MatchedMaterialCompareResult,
  sourceRev: CustomAnodeProfileRevision,
  options: CustomMaterialCompareSvgMetaOptions = {}
): PublicationSvgOptions {
  const locale: Locale = options.locale ?? 'en';
  const cfg = result.sideA.config;
  const sideAName = result.sideA.materialName;
  const sideBName = result.sideB.materialName;
  const tempC = cfg.temperatureK - 273.15;
  const rExtLabel = Number.isFinite(cfg.externalResistanceOhm)
    ? `${formatFixedLocale(cfg.externalResistanceOhm, 0, locale)} Ω`
    : 'OCV';
  const topoLabel = cfg.topology === 'air-cathode-mfc' ? 'Air-Cathode' : 'H-Cell';
  const pPeakA = formatFixedLocale(
    result.sideA.polarizationAnalysis.peakPowerDensityMWpm2,
    1,
    locale
  );
  const pPeakB = formatFixedLocale(
    result.sideB.polarizationAnalysis.peakPowerDensityMWpm2,
    1,
    locale
  );

  const title =
    locale === 'pl'
      ? `Dopasowane porównanie anod: ${sideAName} vs ${sideBName}`
      : `Matched Anode Comparison: ${sideAName} vs ${sideBName}`;

  const subtitle =
    locale === 'pl'
      ? `${topoLabel} · ${cfg.fidelity} · R_ext=${rExtLabel} · T=${formatFixedLocale(tempC, 1, locale)} °C · pH ${formatFixedLocale(cfg.ph, 1, locale)} · P_max: A ${pPeakA} vs B ${pPeakB} mW/m² (norm. A_a)`
      : `${topoLabel} · ${cfg.fidelity} · R_ext=${rExtLabel} · T=${formatFixedLocale(tempC, 1, locale)} °C · pH ${formatFixedLocale(cfg.ph, 1, locale)} · P_max: A ${pPeakA} vs B ${pPeakB} mW/m² (A_a basis)`;

  const statusSummaryA = summarizeCustomRevisionStatusCounts(sourceRev, locale);
  const templateTag = sourceRev.isIllustrativeTemplate
    ? locale === 'pl'
      ? ' · szablon poglądowy'
      : ' · illustrative template'
    : '';
  const sampleTag = sourceRev.sampleCode ? ` [${sourceRev.sampleCode}]` : '';
  const inheritedTag =
    result.sideA.inheritedUnknownParameters && result.sideA.inheritedUnknownParameters.length > 0
      ? locale === 'pl'
        ? ` · dziedziczone(${result.sideA.inheritedUnknownParameters.length})`
        : ` · inherited(${result.sideA.inheritedUnknownParameters.length})`
      : '';

  const targetCustom = options.targetCustomRev ?? result.sideB.config.customAnodeProfile ?? null;
  const sideBProv = targetCustom
    ? `B: ${targetCustom.revisionId} #${targetCustom.contentHash.slice(0, 8)} (${summarizeCustomRevisionStatusCounts(targetCustom, locale)})`
    : locale === 'pl'
      ? `B: katalog ${result.sideB.materialId}`
      : `B: built-in ${result.sideB.materialId}`;

  const scopeNotice =
    locale === 'pl'
      ? 'Predykcja modelu (nie walidacja doświadczalna)'
      : 'Model prediction (not experimental validation)';

  const provenanceFooter = `A: ${sourceRev.revisionId} #${sourceRev.contentHash.slice(0, 8)}${sampleTag} (${statusSummaryA}${templateTag}${inheritedTag}) | ${sideBProv} | ${scopeNotice}`;

  return {
    title,
    subtitle,
    provenanceFooter,
    ...(options.width !== undefined ? { width: options.width } : {}),
    ...(options.height !== undefined ? { height: options.height } : {}),
    ...(options.backgroundColor !== undefined ? { backgroundColor: options.backgroundColor } : {}),
  };
}

/**
 * Composes a standalone publication-ready SVG string for a matched custom-anode comparison
 * by reusing `buildPublicationSvg` with exact revision, content hash, and provenance footer.
 */
export function buildCustomMaterialCompareSvg(
  svgElement: SVGSVGElement,
  result: MatchedMaterialCompareResult,
  sourceRev: CustomAnodeProfileRevision,
  options: CustomMaterialCompareSvgMetaOptions = {}
): string {
  return buildPublicationSvg(
    svgElement,
    buildCustomMaterialCompareSvgOptions(result, sourceRev, options)
  );
}

/**
 * Triggers browser download of a publication-ready SVG for a matched custom-anode comparison.
 */
export function exportCustomMaterialCompareSvg(
  svgElement: SVGSVGElement | null,
  result: MatchedMaterialCompareResult,
  sourceRev: CustomAnodeProfileRevision,
  options: CustomMaterialCompareSvgMetaOptions = {}
): boolean {
  const safeTargetId = result.sideB.materialId.replace(/[^a-zA-Z0-9_-]+/g, '-');
  const filename = `mfc-lab-compare-${sourceRev.revisionId}-vs-${safeTargetId}.svg`;
  return exportPublicationSvg(
    svgElement,
    filename,
    buildCustomMaterialCompareSvgOptions(result, sourceRev, options)
  );
}

/**
 * Formats a matched custom-anode comparison CSV including immutable revision/hash identity
 * and all 5 `#57` L2 porous-anode overpotential decomposition columns.
 */
export function formatCustomMaterialCompareCsv(
  cmp: MatchedMaterialCompareResult,
  sourceRev: CustomAnodeProfileRevision
): string {
  const pFixA = cmp.sideA.polarizationAnalysis.fixedLoadPowerDensityMWpm2;
  const pFixB = cmp.sideB.polarizationAnalysis.fixedLoadPowerDensityMWpm2;
  const pPeakA = cmp.sideA.polarizationAnalysis.peakPowerDensityMWpm2;
  const pPeakB = cmp.sideB.polarizationAnalysis.peakPowerDensityMWpm2;
  const rOptA = cmp.sideA.polarizationAnalysis.optimalResistanceOhm;
  const rOptB = cmp.sideB.polarizationAnalysis.optimalResistanceOhm;
  const outA = cmp.sideA.snapshot.outputs;
  const outB = cmp.sideB.snapshot.outputs;
  const rows = [
    [
      'side',
      'material_id',
      'material_name',
      'revision_id',
      'content_hash',
      'is_illustrative_template',
      'fixed_power_mW_m2',
      'peak_power_mW_m2',
      'optimal_load_ohm',
      'voltage_mV',
      'ohmic_R_ohm',
      'ce_inst_pct',
      'anode_total_overpotential_V',
      'anode_bv_activation_loss_V',
      'anode_porous_matrix_ohmic_loss_V',
      'anode_porous_ionic_loss_V',
      'anode_pore_concentration_loss_V',
      'limiting_regime',
    ].join(','),
    [
      'A_custom',
      cmp.sideA.materialId,
      csvCell(cmp.sideA.materialName),
      sourceRev.revisionId,
      sourceRev.contentHash,
      sourceRev.isIllustrativeTemplate ? 'true' : 'false',
      pFixA.toFixed(3),
      pPeakA.toFixed(3),
      rOptA !== null ? rOptA.toFixed(2) : '',
      (outA.voltageV * 1000).toFixed(2),
      outA.effectiveInternalResistanceOhm.toFixed(3),
      (outA.instantaneousCe * 100).toFixed(2),
      outA.anodeTotalOverpotentialV.toFixed(6),
      outA.anodeBvActivationLossV.toFixed(6),
      outA.anodePorousMatrixOhmicLossV.toFixed(6),
      outA.anodePorousIonicLossV.toFixed(6),
      outA.anodePoreConcentrationLossV.toFixed(6),
      cmp.sideA.limitingDiagnosis.primaryMechanism,
    ].join(','),
    [
      'B_reference',
      cmp.sideB.materialId,
      csvCell(cmp.sideB.materialName),
      cmp.sideB.customRevisionId ?? 'built-in',
      cmp.sideB.config.customAnodeProfile?.contentHash ?? 'built-in',
      cmp.sideB.config.customAnodeProfile?.isIllustrativeTemplate ? 'true' : 'false',
      pFixB.toFixed(3),
      pPeakB.toFixed(3),
      rOptB !== null ? rOptB.toFixed(2) : '',
      (outB.voltageV * 1000).toFixed(2),
      outB.effectiveInternalResistanceOhm.toFixed(3),
      (outB.instantaneousCe * 100).toFixed(2),
      outB.anodeTotalOverpotentialV.toFixed(6),
      outB.anodeBvActivationLossV.toFixed(6),
      outB.anodePorousMatrixOhmicLossV.toFixed(6),
      outB.anodePorousIonicLossV.toFixed(6),
      outB.anodePoreConcentrationLossV.toFixed(6),
      cmp.sideB.limitingDiagnosis.primaryMechanism,
    ].join(','),
  ];
  return rows.join('\n');
}

export interface L2AnodeOverpotentialJsonPayload {
  readonly schemaVersion: typeof CURRENT_SCHEMA_VERSION;
  readonly exportType: 'mfc-lab-l2-anode-overpotential-breakdown';
  readonly exportedAtUtc: string;
  readonly topology: SimulationConfig['topology'];
  readonly fidelity: SimulationConfig['fidelity'];
  readonly anodeMaterialId: string;
  readonly customAnodeRevisionId: string | null;
  readonly customAnodeContentHash: string | null;
  readonly externalResistanceOhm: number;
  readonly units: {
    readonly voltage: 'V';
    readonly currentDensity: 'A/m²';
    readonly powerDensityAnode: 'mW/m²';
  };
  readonly operatingPoint: {
    readonly reversibleVoltageV: number;
    readonly terminalVoltageV: number;
    readonly currentDensityApm2: number;
    readonly powerDensityAnodeMWPerM2: number;
    readonly solverStatus: SimulationSnapshot['outputs']['solverStatus'];
  };
  readonly anodeOverpotentialDecomposition: {
    readonly anodeTotalOverpotentialV: number;
    readonly anodeBvActivationLossV: number;
    readonly anodePorousMatrixOhmicLossV: number;
    readonly anodePorousIonicLossV: number;
    readonly anodePoreConcentrationLossV: number;
    readonly closureResidualV: number;
  };
  readonly cellLossLedger: {
    readonly anodeActivationLossV: number;
    readonly cathodeActivationLossV: number;
    readonly ohmicLossV: number;
    readonly concentrationLossV: number;
    readonly voltageBalanceResidualV: number;
  };
  readonly porousPropertyProvenance:
    | NonNullable<SimulationSnapshot['l2Profile']>['porousPropertyProvenance']
    | null;
}

/**
 * Builds a reproducible JSON payload exposing all 5 `#57` L2 anode overpotential
 * decomposition terms alongside exact closure and Kirchhoff residuals.
 */
export function buildL2AnodeOverpotentialJsonPayload(
  snapshot: SimulationSnapshot,
  config: SimulationConfig,
  exportedAtUtc = new Date().toISOString()
): L2AnodeOverpotentialJsonPayload {
  const out = snapshot.outputs;
  const lb = out.lossBreakdown;
  const sum4 =
    lb.anodeBvActivationLossV +
    lb.anodePorousMatrixOhmicLossV +
    lb.anodePorousIonicLossV +
    lb.anodePoreConcentrationLossV;
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportType: 'mfc-lab-l2-anode-overpotential-breakdown',
    exportedAtUtc,
    topology: config.topology,
    fidelity: config.fidelity,
    anodeMaterialId: config.anodeMaterialId,
    customAnodeRevisionId: config.customAnodeProfile?.revisionId ?? null,
    customAnodeContentHash: config.customAnodeProfile?.contentHash ?? null,
    externalResistanceOhm: config.externalResistanceOhm,
    units: {
      voltage: 'V',
      currentDensity: 'A/m²',
      powerDensityAnode: 'mW/m²',
    },
    operatingPoint: {
      reversibleVoltageV: lb.reversibleVoltageV,
      terminalVoltageV: lb.terminalVoltageV,
      currentDensityApm2: out.anodeCurrentDensityApm2,
      powerDensityAnodeMWPerM2: snapshot.powerDensityMWPerM2,
      solverStatus: out.solverStatus,
    },
    anodeOverpotentialDecomposition: {
      anodeTotalOverpotentialV: lb.anodeTotalOverpotentialV,
      anodeBvActivationLossV: lb.anodeBvActivationLossV,
      anodePorousMatrixOhmicLossV: lb.anodePorousMatrixOhmicLossV,
      anodePorousIonicLossV: lb.anodePorousIonicLossV,
      anodePoreConcentrationLossV: lb.anodePoreConcentrationLossV,
      closureResidualV: lb.anodeTotalOverpotentialV - sum4,
    },
    cellLossLedger: {
      anodeActivationLossV: lb.anodeActivationLossV,
      cathodeActivationLossV: lb.cathodeActivationLossV,
      ohmicLossV: lb.ohmicLossV,
      concentrationLossV: lb.concentrationLossV,
      voltageBalanceResidualV: lb.voltageBalanceResidualV,
    },
    porousPropertyProvenance: snapshot.l2Profile?.porousPropertyProvenance ?? null,
  };
}

/**
 * Formats canonical SI CSV exposing all 5 `#57` L2 anode overpotential decomposition fields
 * (`anodeTotalOverpotentialV`, `anodeBvActivationLossV`, `anodePorousMatrixOhmicLossV`,
 * `anodePorousIonicLossV`, `anodePoreConcentrationLossV`) plus exact closure & Kirchhoff residuals.
 */
export function formatL2AnodeOverpotentialCsv(
  snapshot: SimulationSnapshot,
  config: SimulationConfig
): string {
  const out = snapshot.outputs;
  const lb = out.lossBreakdown;
  const sum4 =
    lb.anodeBvActivationLossV +
    lb.anodePorousMatrixOhmicLossV +
    lb.anodePorousIonicLossV +
    lb.anodePoreConcentrationLossV;
  const closureResidualV = lb.anodeTotalOverpotentialV - sum4;
  const customRev = config.customAnodeProfile;
  const header = [
    `# MFC Lab Anode Overpotential Decomposition (${config.topology}, ${config.fidelity}, anode=${config.anodeMaterialId}${customRev ? ` @ ${customRev.revisionId} #${customRev.contentHash.slice(0, 8)}` : ''})`,
    [
      'topology',
      'fidelity',
      'anode_material_id',
      'custom_revision_id',
      'custom_content_hash',
      'external_resistance_ohm',
      'reversible_voltage_V',
      'voltage_V',
      'current_density_A_m2',
      'power_density_anode_mW_m2',
      'anode_total_overpotential_V',
      'anode_bv_activation_loss_V',
      'anode_porous_matrix_ohmic_loss_V',
      'anode_porous_ionic_loss_V',
      'anode_pore_concentration_loss_V',
      'cathode_activation_loss_V',
      'ohmic_loss_V',
      'concentration_loss_V',
      'voltage_balance_residual_V',
      'l2_decomposition_closure_residual_V',
      'solver_status',
    ].join(','),
  ];
  const row = [
    config.topology,
    config.fidelity,
    config.anodeMaterialId,
    customRev?.revisionId ?? '',
    customRev?.contentHash ?? '',
    csvCell(config.externalResistanceOhm),
    lb.reversibleVoltageV.toFixed(6),
    lb.terminalVoltageV.toFixed(6),
    out.anodeCurrentDensityApm2.toFixed(6),
    snapshot.powerDensityMWPerM2.toFixed(4),
    lb.anodeTotalOverpotentialV.toFixed(6),
    lb.anodeBvActivationLossV.toFixed(6),
    lb.anodePorousMatrixOhmicLossV.toFixed(6),
    lb.anodePorousIonicLossV.toFixed(6),
    lb.anodePoreConcentrationLossV.toFixed(6),
    lb.cathodeActivationLossV.toFixed(6),
    lb.ohmicLossV.toFixed(6),
    lb.concentrationLossV.toFixed(6),
    lb.voltageBalanceResidualV.toExponential(4),
    closureResidualV.toExponential(4),
    out.solverStatus,
  ]
    .map(csvCell)
    .join(',');
  return [...header, row].join('\n');
}
