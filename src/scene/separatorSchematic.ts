/**
 * Schematic (NOT to scale) on-screen thickness of an optional separator, in scene units.
 *
 * Real separators span 51 µm (thin Nafion) to several mm (ceramic walls) — far too thin to
 * see at reactor scale. The rendered slab grows logarithmically with the solver's effective
 * thickness so relative changes stay visible and monotonic, and the UI labels it schematic.
 * Nafion 117 (183 µm) maps to ≈ 0.021 units, matching the previous fixed slab.
 */
export function separatorSchematicThickness(effectiveThicknessM: number | null): number {
  if (effectiveThicknessM === null || !Number.isFinite(effectiveThicknessM) || effectiveThicknessM <= 0) {
    return 0;
  }
  const raw = 0.01 + 0.006 * Math.log2(effectiveThicknessM / 50e-6);
  return Math.min(0.056, Math.max(0.01, raw));
}
