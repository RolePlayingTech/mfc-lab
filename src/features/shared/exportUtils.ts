import { serializeSimulationJson } from '../../simulation/serialization.ts';
import type {
  ControlledMatrixResult,
  Sweep1DResult,
  Sweep2DResult,
  SyncDualCompareResult,
} from '../../simulation/sweeps.ts';
import { SWEEP_PARAMETER_SPECS } from '../../simulation/sweeps.ts';
import type { UncertaintyAnalysisResult } from '../../simulation/uncertainty.ts';

export function triggerFileDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function resolveCssVarColor(raw: string, rootStyles: CSSStyleDeclaration | null): string {
  if (!raw || !raw.includes('var(')) return raw;
  return raw.replace(/var\((--[a-zA-Z0-9_-]+)\)/g, (_, name: string) => {
    const resolved = rootStyles?.getPropertyValue(name).trim();
    return resolved && resolved.length > 0 ? resolved : '#334155';
  });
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
  const themedRoot =
    (svgElement.closest('.lab-shell') as HTMLElement | null) ??
    (typeof document !== 'undefined' ? document.documentElement : null);
  const computed =
    typeof window !== 'undefined' && themedRoot ? window.getComputedStyle(themedRoot) : null;

  // Resolve all CSS custom properties in attributes & inline styles
  const colorAttrs = ['stroke', 'fill', 'stop-color', 'color'];
  const allNodes = [clone, ...Array.from(clone.querySelectorAll('*'))];
  for (const node of allNodes) {
    for (const attr of colorAttrs) {
      const val = node.getAttribute(attr);
      if (val && val.includes('var(')) {
        node.setAttribute(attr, resolveCssVarColor(val, computed));
      }
    }
    const styleAttr = node.getAttribute('style');
    if (styleAttr && styleAttr.includes('var(')) {
      node.setAttribute('style', resolveCssVarColor(styleAttr, computed));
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

  const bg = options.backgroundColor ?? '#ffffff';
  const titleColor = '#0f172a';
  const mutedColor = '#475569';
  const borderColor = '#e2e8f0';

  const innerContent = clone.innerHTML;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}">
  <style>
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

export function formatSweep1DCsv(result: Sweep1DResult): string {
  const spec = SWEEP_PARAMETER_SPECS[result.parameterId];
  const header = [
    `# MFC Lab 1D Parametric Sweep (${result.topology}, ${result.fidelity}, mode=${result.mode})`,
    [
      'index',
      `${result.parameterId}_${spec.canonicalUnit}`,
      `display_${spec.displayUnit}`,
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

export function formatSweep2DCsv(result: Sweep2DResult): string {
  const xSpec = SWEEP_PARAMETER_SPECS[result.xParam];
  const ySpec = SWEEP_PARAMETER_SPECS[result.yParam];
  const header = [
    `# MFC Lab 2D Heatmap Sweep (${result.topology}, ${result.fidelity}, metric=${result.metric})`,
    [
      'xi',
      'yi',
      `${result.xParam}_${xSpec.canonicalUnit}`,
      `x_display_${xSpec.displayUnit}`,
      `${result.yParam}_${ySpec.canonicalUnit}`,
      `y_display_${ySpec.displayUnit}`,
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

  const header = [
    `# MFC Lab Synchronized Dual Compare (reference polarization): A="${result.caseA.label}" vs B="${result.caseB.label}"`,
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
