/**
 * Backwards-compatible pure ESM re-export barrel.
 * Keeps `CorpusRangeHint` tiny for eager callers (e.g. `ExplorePanel`) while letting Vite/Rollup
 * tree-shake heavy SVG analysis charts (`AnalysisMiniCharts.tsx`) strictly into lazy Research chunks.
 */
export { CorpusRangeHint } from './CorpusRangeHint.tsx';
export {
  CathodeTafelChart,
  HalfCellPolarizationChart,
  L2PorousAnodeProfileChart,
  LossBreakdownChart,
  type OperatingPointMarker,
  PolarizationChart,
  SensitivityTornadoChart,
} from './AnalysisMiniCharts.tsx';
