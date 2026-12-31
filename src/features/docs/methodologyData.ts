import {
  CATHODE_MATERIALS,
  GDL_CATALOG,
  getAnodeMaterial,
} from '../../data/catalogs/materials.ts';
import { AIR_CATHODE_MFC_PRESET } from '../../data/presets.ts';
import {
  L2_POROUS_AEROBIC_O2_SCAVENGING_MAX_MOL_PER_M2_S,
  PHYSICAL_CONSTANTS,
  SUBSTRATE_THERMODYNAMICS,
} from '../../simulation/constants.ts';
import {
  DEVELOPED_REFERENCE_BIOMASS_FRACTION,
  INOCULUM_STARTUP_PROFILES,
} from '../../simulation/engine.ts';
import { DEFAULT_L2_MESH_NODES } from '../../simulation/l2PorousAnode.ts';
import type { MethodologyLevelGuide } from './docTypes.ts';

function fmt(n: number, digits = 4): { readonly en: string; readonly pl: string } {
  const abs = Math.abs(n);
  const en =
    abs !== 0 && (abs < 1e-3 || abs >= 1e5)
      ? n.toExponential(Math.max(2, digits - 1))
      : String(Number(n.toPrecision(digits)));
  return { en, pl: en.replace('.', ',') };
}

const ACETATE = SUBSTRATE_THERMODYNAMICS.acetate;
const PT_C = CATHODE_MATERIALS.find((c) => c.id === 'pt-c');
const GDL_4DL = GDL_CATALOG.find((g) => g.id === 'ptfe-4dl');
const CARBON_FELT = getAnodeMaterial('carbon-felt');

const PRESET_TEMP_C = AIR_CATHODE_MFC_PRESET.temperatureK - 273.15;
const PRESET_CAT_LOAD = AIR_CATHODE_MFC_PRESET.catalystLoadingMgPerCm2 ?? 0.5;
const PRESET_AREA_CM2 = (AIR_CATHODE_MFC_PRESET.anodeAreaM2 ?? 0.0025) * 1e4;
const PRESET_GAP_CM = AIR_CATHODE_MFC_PRESET.electrodeSpacingM * 100;
const PRESET_RH_PCT = (AIR_CATHODE_MFC_PRESET.airSideRelativeHumidity ?? 0.5) * 100;
const PRESET_YO2 = AIR_CATHODE_MFC_PRESET.airSideOxygenMoleFraction ?? PHYSICAL_CONSTANTS.AMBIENT_O2_MOLE_FRACTION;
const PRESET_PT_HALF = PT_C?.utilizationHalfLoadingMgPerCm2?.value ?? 0.15;
const PRESET_GDL_SW = GDL_4DL?.defaultWaterSaturation.value ?? 0.12;
const PRESET_GDL_EPS = GDL_4DL?.porosity.value ?? 0.6;
const PRESET_GDL_TAU = GDL_4DL?.tortuosity.value ?? 2.2;
const PRESET_GDL_THICK_UM = (GDL_4DL?.thicknessM.value ?? 4.5e-4) * 1e6;
const PRESET_GDL_CL_UM = (GDL_4DL?.catalystLiquidFilmM.value ?? 6.0e-6) * 1e6;
const PRESET_FELT_EPS = CARBON_FELT.porosity.value ?? 0.9;
const PRESET_FELT_AS = CARBON_FELT.volumetricSurfaceAreaM2PerM3.value ?? 22000;
const PRESET_FELT_SIGMA = CARBON_FELT.effectivePorousConductivitySPerM.value ?? 280;

const FRESH_THICK_UM = Math.round(
  ((INOCULUM_STARTUP_PROFILES.fresh.attachedActiveBiofilmKgPerM2 +
    INOCULUM_STARTUP_PROFILES.fresh.attachedInactiveBiofilmKgPerM2) /
    PHYSICAL_CONSTANTS.BIOFILM_DENSITY_KG_PER_M3) *
    1e6 *
    10
) / 10;

const PARTIAL_THICK_UM = Math.round(
  ((INOCULUM_STARTUP_PROFILES.partial.attachedActiveBiofilmKgPerM2 +
    INOCULUM_STARTUP_PROFILES.partial.attachedInactiveBiofilmKgPerM2) /
    PHYSICAL_CONSTANTS.BIOFILM_DENSITY_KG_PER_M3) *
    1e6
);

const REF_BIOFILM_UM = Math.round(DEVELOPED_REFERENCE_BIOMASS_FRACTION * 100);

/**
 * Step-by-step pedagogical methodology guides for all three deployed fidelity levels
 * (L0, L1, L2). Every numeric baseline is derived directly from the canonical typed
 * constants, catalogs, and presets — never copied manually into prose.
 */
export const METHODOLOGY_LEVEL_GUIDES: readonly MethodologyLevelGuide[] = [
  // =========================================================================
  // LEVEL 1 · L0 — ANALYTIC BENCHMARK CIRCUIT
  // =========================================================================
  {
    fidelity: 'L0',
    tierIndex: 1,
    badge: { en: 'Tier 1 · L0', pl: 'Poziom 1 · L0' },
    tabLabel: { en: 'L0 · Analytic circuit', pl: 'L0 · Obwód analityczny' },
    tabSubtitle: {
      en: 'Tier 1 · Linear Thévenin benchmark (no biology)',
      pl: '1. stopień · Wzorzec Thévenina (bez biologii)',
    },
    title: {
      en: 'L0 — Analytic Equivalent Circuit Benchmark (Zero Biology, Zero Material Coupling)',
      pl: 'L0 — Analityczny obwód zastępczy (bez biologii i bez sprzężenia materiałowego)',
    },
    subtitle: {
      en: 'The simplest tier: treats the cell as an ideal linear voltage source E_oc in series with a fixed lumped internal resistance R_int.',
      pl: 'Najprostszy poziom modelowania: traktuje ogniwo jako liniowe źródło napięciowe E_oc z szeregową, zadaną ręcznie rezystancją wewnętrzną R_int.',
    },
    exampleId: 'worked-l0-matched',
    exampleNote: {
      en: 'Live numbers below come from Worked Example D (E_oc = 0.76 V, R_int = R_ext = 25 Ω, A_a = 25 cm²).',
      pl: 'Żywe liczby poniżej pochodzą z Przykładu D (E_oc = 0,76 V, R_int = R_ext = 25 Ω, A_a = 25 cm²).',
    },
    includesPhysics: [
      {
        en: 'Exact Ohm / Kirchhoff voltage division between R_int and external load R_ext.',
        pl: 'Dokładny podział napięcia Ohma / Kirchhoffa między rezystancją wewnętrzną R_int i obciążeniem R_ext.',
      },
      {
        en: 'Closed-form power, area-normalized power densities (P/A_a, P/A_c), and volumetric power (P/V_liq).',
        pl: 'Zamknięte wzory na moc elektryczną oraz gęstości mocy na powierzchnię elektrod (P/A_a, P/A_c) i objętość cieczy (P/V_liq).',
      },
      {
        en: 'Exact maximum-power matching verification at R_ext = R_int (P_max = E_oc² / (4·R_int)).',
        pl: 'Weryfikacja dopasowania mocy maksymalnej dla R_ext = R_int (P_max = E_oc² / (4·R_int)).',
      },
    ],
    approximations: [
      {
        en: 'No Nernst equation: temperature, pH, substrate type, and COD concentration have ZERO effect on voltage.',
        pl: 'Brak równania Nernsta: temperatura, pH, rodzaj substratu i stężenie ChZT NIE wpływają na napięcie.',
      },
      {
        en: 'No Butler–Volmer activation kinetics, no GDL oxygen mass-transfer limit, and no anode/cathode material or catalyst coupling.',
        pl: 'Brak kinetyki aktywacyjnej Butlera–Volmera, braku limitu transportu O₂ przez GDL oraz brak wpływu materiałów elektrod, katalizatorów i separatora.',
      },
      {
        en: 'No biofilm growth or COD consumption in time-dependent mode (Band 2 integrates only charge Q and energy E); spatial fields are strictly null.',
        pl: 'Brak wzrostu biofilmu i zużycia ChZT w trybie czasowym (Pasmo 2 całkuje wyłącznie ładunek Q i energię E); brak pól przestrzennych (null).',
      },
    ],
    steps: [
      {
        id: 'step-l0-1',
        fidelity: 'L0',
        stepNumber: 1,
        title: {
          en: 'Cell current I and terminal voltage V_term (Ohm’s law)',
          pl: 'Prąd ogniwa I oraz napięcie na zaciskach V_term (prawo Ohma)',
        },
        shortLabel: { en: '1. Ohm & V_term', pl: '1. Prawo Ohma' },
        whatIsCalculated: {
          en: 'Computes the steady circuit current I [A], terminal voltage V_term [V], and internal ohmic drop η_ohm [V] directly from three manual inputs.',
          pl: 'Wylicza prąd w obwodzie I [A], napięcie na zaciskach V_term [V] oraz spadek omowy η_ohm [V] bezpośrednio z trzech ręcznych parametrów.',
        },
        formulaLines: [
          'I = E_oc / (R_int + R_ext)   (for finite R_ext > 0;  I = 0 at OCV)',
          'V_term = I · R_ext           (V_term = E_oc at OCV)',
          'η_ohm = I · R_int',
        ],
        assumptionsNote: {
          en: 'Assumes strictly linear polarization V(I) = E_oc − I·R_int with no activation bend at low current and no concentration drop at high current.',
          pl: 'Zakłada ściśle liniową charakterystykę V(I) = E_oc − I·R_int bez zakrzywienia aktywacyjnego przy małych prądach ani załamania dyfuzyjnego przy wysokich prądach.',
        },
        paramOrigins: [
          {
            symbol: 'E_oc',
            name: { en: 'Manual open-circuit voltage', pl: 'Ręczne napięcie obwodu otwartego' },
            value: { en: '0.76', pl: '0,76' },
            unit: 'V',
            sourceKind: 'user_control',
            originDetail: {
              en: 'Entered directly by the user in L0 mode (not computed from Nernst thermodynamics).',
              pl: 'Ustawiane bezpośrednio przez użytkownika w trybie L0 (nie pochodzi z równania Nernsta).',
            },
            targetAnchor: 'param-internal-resistance-l0',
          },
          {
            symbol: 'R_int',
            name: { en: 'Manual lumped internal resistance', pl: 'Ręczna rezystancja wewnętrzna' },
            value: { en: '25', pl: '25' },
            unit: 'Ω',
            sourceKind: 'user_control',
            originDetail: {
              en: 'Entered directly by the user as one lumped resistance (ignores electrolyte conductivity and separator).',
              pl: 'Ustawiane bezpośrednio przez użytkownika jako pojedyncza skupiona rezystancja (pomija przewodność elektrolitu i membranę).',
            },
            targetAnchor: 'param-internal-resistance-l0',
          },
          {
            symbol: 'R_ext',
            name: { en: 'External load resistance', pl: 'Rezystancja obciążenia zewnętrznego' },
            value: { en: '25 (or ∞ = OCV)', pl: '25 (lub ∞ = OCV)' },
            unit: 'Ω',
            sourceKind: 'user_control',
            originDetail: {
              en: 'Controlled by the External Load slider or Open Circuit toggle in the Lab.',
              pl: 'Ustawiane suwakiem Obciążenie zewnętrzne R_ext lub przełącznikiem obwodu otwartego (OCV).',
            },
            targetAnchor: 'param-external-resistance',
          },
        ],
        liveResultKey: 'l0-circuit',
        equationAnchor: 'eq-l0-circuit',
        codeLocator: { file: 'src/simulation/engine.ts', symbol: 'evaluateCircuit (L0 branch)' },
      },
      {
        id: 'step-l0-2',
        fidelity: 'L0',
        stepNumber: 2,
        title: {
          en: 'Electrical power P and normalized power densities (p_a, p_c, p_V)',
          pl: 'Moc elektryczna P oraz znormalizowane gęstości mocy (p_a, p_c, p_V)',
        },
        shortLabel: { en: '2. Power & densities', pl: '2. Moc i gęstości' },
        whatIsCalculated: {
          en: 'Computes electrical power P [W] and normalizes it separately by projected anode area A_a, cathode area A_c, and liquid working volume V_liq.',
          pl: 'Wylicza moc elektryczną P [W] i normalizuje ją osobno względem rzutowanej powierzchni anody A_a, katody A_c oraz objętości roboczej cieczy V_liq.',
        },
        formulaLines: [
          'P = V_term · I = I² · R_ext   [W]',
          'p_a = (P / A_a) · 1000   [mW/m² anode],   p_c = (P / A_c) · 1000   [mW/m² cathode]',
          'p_V = P / V_liq   [W/m³ liquid]',
        ],
        assumptionsNote: {
          en: 'Projected geometric areas A_a and A_c are strictly separated from BET or biologically accessible area (no hidden area mixing).',
          pl: 'Rzutowane powierzchnie geometryczne A_a i A_c są ściśle oddzielone od powierzchni BET i aktywnej powierzchni biofilmu.',
        },
        paramOrigins: [
          {
            symbol: 'I, V_term',
            name: { en: 'Cell current and terminal voltage', pl: 'Prąd i napięcie na zaciskach' },
            value: { en: 'from Step 1', pl: 'z Kroku 1' },
            unit: 'A, V',
            sourceKind: 'derived_step',
            originDetail: {
              en: 'Passed directly from Step 1 (Ohm’s law evaluation).',
              pl: 'Przekazane bezpośrednio z Kroku 1 (prawo Ohma).',
            },
            targetAnchor: 'step-l0-1',
          },
          {
            symbol: 'A_a, A_c',
            name: { en: 'Projected anode & cathode areas', pl: 'Powierzchnie rzutowane anody i katody' },
            value: { en: `${PRESET_AREA_CM2} cm² (${fmt(AIR_CATHODE_MFC_PRESET.anodeAreaM2).en} m²)`, pl: `${PRESET_AREA_CM2} cm² (${fmt(AIR_CATHODE_MFC_PRESET.anodeAreaM2).pl} m²)` },
            unit: 'm²',
            sourceKind: 'user_control',
            originDetail: {
              en: 'Set via the electrode area controls in the reactor geometry panel.',
              pl: 'Ustawiane w panelu geometrii reaktora (powierzchnia anody i katody).',
            },
            targetAnchor: 'param-geometry-areas-spacing',
          },
          {
            symbol: 'V_liq',
            name: { en: 'Effective liquid working volume', pl: 'Efektywna objętość robocza cieczy' },
            value: { en: 'from chamber volume', pl: 'z objętości komory' },
            unit: 'm³',
            sourceKind: 'user_control',
            originDetail: {
              en: 'Derived from user-configured chamber dimensions minus solid anode material displacement.',
              pl: 'Wyznaczana z wymiarów komory zadanych przez użytkownika (pomniejszona o objętość stałego materiału anody).',
            },
            targetAnchor: 'param-geometry-areas-spacing',
          },
        ],
        liveResultKey: 'l0-power',
        equationAnchor: 'eq-l0-circuit',
        codeLocator: { file: 'src/simulation/engine.ts', symbol: 'buildSnapshot' },
      },
      {
        id: 'step-l0-3',
        fidelity: 'L0',
        stepNumber: 3,
        title: {
          en: 'Time integration in Band 2 (cumulative charge & energy only)',
          pl: 'Całkowanie w czasie w Paśmie 2 (wyłącznie ładunek i energia)',
        },
        shortLabel: { en: '3. Band 2 time', pl: '3. Czas (Pasmo 2)' },
        whatIsCalculated: {
          en: 'Accumulates transferred electrical charge Q(t) [C] and electrical energy E(t) [J] over the selected experiment duration.',
          pl: 'Sumuje przeniesiony ładunek elektryczny Q(t) [C] oraz energię elektryczną E(t) [J] w zadanym czasie trwania eksperymentu.',
        },
        formulaLines: [
          'Q(t + Δt) = Q(t) + I · Δt   [C]',
          'E(t + Δt) = E(t) + P · Δt   [J]',
          'dS/dt = 0,   dX_bio/dt = 0   (frozen biology & substrate in L0)',
        ],
        assumptionsNote: {
          en: 'L0 deliberately freezes COD and biomass so time-stepping remains an exact algebraic integral of constant power.',
          pl: 'Poziom L0 celowo zamraża ChZT i biomasę, dzięki czemu krok czasowy pozostaje dokładną całką stałej mocy.',
        },
        paramOrigins: [
          {
            symbol: 'Δt',
            name: { en: 'Simulation time step / duration', pl: 'Krok i czas trwania eksperymentu' },
            value: { en: '7 / 14 / 30 / 60 days', pl: '7 / 14 / 30 / 60 dni' },
            unit: 's',
            sourceKind: 'user_control',
            originDetail: {
              en: 'Selected in Band 2 (Dynamic Experiment) duration controls.',
              pl: 'Wybierane przez użytkownika w Paśmie 2 (Eksperyment w czasie).',
            },
            targetAnchor: 'state-dynamic-vars',
          },
          {
            symbol: 'I, P',
            name: { en: 'Constant L0 current & power', pl: 'Stały prąd i moc L0' },
            value: { en: 'from Steps 1–2', pl: 'z Kroków 1–2' },
            unit: 'A, W',
            sourceKind: 'derived_step',
            originDetail: {
              en: 'Unchanged unless the user logs an external-load intervention during the run.',
              pl: 'Stałe w czasie, chyba że użytkownik wprowadzi interwencję obciążenia podczas eksperymentu.',
            },
            targetAnchor: 'step-l0-2',
          },
        ],
        liveResultKey: 'l0-time',
        equationAnchor: 'eq-l0-circuit',
        codeLocator: { file: 'src/simulation/engine.ts', symbol: 'stepSimulation (L0 branch)' },
      },
    ],
  },

  // =========================================================================
  // LEVEL 2 · L1 — REDUCED WELL-MIXED ELECTROCHEMICAL-BIOLOGICAL MODEL (0D)
  // =========================================================================
  {
    fidelity: 'L1',
    tierIndex: 2,
    badge: { en: 'Tier 2 · L1', pl: 'Poziom 2 · L1' },
    tabLabel: { en: 'L1 · Coupled 0D model', pl: 'L1 · Model skupiony 0D' },
    tabSubtitle: {
      en: 'Tier 2 · Nernst + Butler–Volmer + GDL O₂ + biofilm',
      pl: '2. stopień · Nernst + BV + GDL O₂ + biofilm',
    },
    title: {
      en: 'L1 — Coupled Well-Mixed Electrochemical, Transport & Biofilm Model (0D)',
      pl: 'L1 — Sprzężony model elektrochemiczny, transportowy i biofilmu (0D, jednorodny anolit)',
    },
    subtitle: {
      en: 'The flagship fast physical model: computes Nernst potentials, temperature-scaled ohmic breakdown, two-film cathode O₂ transport, asymmetric Butler–Volmer kinetics, a single Kirchhoff operating point, and 3-pathway COD conservation.',
      pl: 'Podstawowy model fizyczny: liczy potencjały Nernsta, rezystancję omową zależną od temperatury, dwustrefowy transport O₂ w katodzie, niesymetryczną kinetykę Butlera–Volmera, jeden spójny punkt pracy Kirchhoffa oraz 3-ścieżkowy bilans ChZT.',
    },
    exampleId: 'worked-air-l1',
    exampleNote: {
      en: `Live numbers below come from Worked Example A (Default Air-Cathode preset: graphite brush + 450 °C, Pt/C ${PRESET_CAT_LOAD} mg/cm², PTFE 4-DL, Geobacter, acetate ${AIR_CATHODE_MFC_PRESET.initialCodKgPerM3} g COD/L, ${PRESET_TEMP_C} °C, pH ${AIR_CATHODE_MFC_PRESET.ph}, R_ext = ${AIR_CATHODE_MFC_PRESET.externalResistanceOhm} Ω).`,
      pl: `Żywe liczby poniżej pochodzą z Przykładu A (domyślny preset katody powietrznej: szczotka grafitowa + 450 °C, Pt/C ${fmt(PRESET_CAT_LOAD, 2).pl} mg/cm², PTFE 4-DL, Geobacter, octan ${fmt(AIR_CATHODE_MFC_PRESET.initialCodKgPerM3, 2).pl} g ChZT/L, ${PRESET_TEMP_C} °C, pH ${fmt(AIR_CATHODE_MFC_PRESET.ph, 2).pl}, R_ext = ${AIR_CATHODE_MFC_PRESET.externalResistanceOhm} Ω).`,
    },
    includesPhysics: [
      {
        en: 'Half-cell Nernst thermodynamics with substrate couple resolution (fermentable glucose → acetate unless direct oxidation is documented) and Ag/AgCl temperature shift.',
        pl: 'Termodynamika półogniw (równanie Nernsta) z właściwą parą redoks na elektrodzie (fermentowalna glukoza → octan, z wyjątkiem Rhodoferax T118) i skalą Ag/AgCl.',
      },
      {
        en: 'Derived ohmic breakdown (electrolyte Arrhenius scaling, single-resolver separator thickness law, electrodes, contacts) and two-film gas/liquid cathode O₂ transport.',
        pl: 'Fizyczny rozkład rezystancji omowej (skalowanie Arrheniusa elektrolitu, jednolite prawo grubości separatora, elektrody, styki) i dwustrefowy transport O₂ w GDL.',
      },
      {
        en: 'Asymmetric single-electron (n_rds = 1) Butler–Volmer kinetics, decoupled ORR vs parasitic O₂ crossover, and closed 3-pathway COD + 4-state biofilm ODEs (RK4).',
        pl: 'Niesymetryczna kinetyka Butlera–Volmera (n_rds = 1), rozdzielenie ORR od pasożytniczej dyfuzji O₂ oraz zamknięty 3-ścieżkowy bilans ChZT i 4-stanowa dynamika biofilmu (RK4).',
      },
    ],
    approximations: [
      {
        en: 'Well-mixed 0D bulk anolyte: no spatial gradients of substrate, O₂, or potential inside the anode (anode thickness L_a changes geometry V_liq and d_ac only — switch to L2 for 1D porous fields).',
        pl: 'Idealnie wymieszany anolit (0D): brak gradientów przestrzennych substratu, O₂ i potencjału w głąb anody (grubość anody L_a zmienia tu tylko geometrię V_liq i d_ac — dla pól 1D przełącz na L2).',
      },
      {
        en: 'Band 1 uses a declared developed-biofilm reference (~65 µm, 100% acclimation), NOT a computed steady state; cathode always uses 4e⁻ ORR thermodynamics (#27; aqueous CO₂/HCO₃⁻/CO₃²⁻ speciation and 2-pool 4e⁻ Shewanella/Desulfovibrio lactate → acetate are both modeled across L1 and L2).',
        pl: 'Pasmo 1 używa zadeklarowanego stanu referencyjnego biofilmu (~65 µm, aklimatyzacja 100%), a NIE obliczonego stanu ustalonego; katoda zawsze używa termodynamiki 4e⁻ ORR (#27; wodna specjacja CO₂/HCO₃⁻/CO₃²⁻ oraz 2-pulowy szlak 4e⁻ mleczan → octan dla Shewanella/Desulfovibrio są już modelowane w L1 i L2).',
      },
      {
        en: 'Static catalog GDL water saturation s_w omits hydrostatic weeping/flooding on bare 0-DL cloth (#44), and separator model omits neutral-pH cation competition / pH-splitting (#26).',
        pl: 'Statyczne nasycenie wodą GDL (s_w) pomija przeciekanie i zalewanie gołej tkaniny 0-DL (#44), a model separatora nie uwzględnia konkurencji kationów ani rozszczepienia pH (#26).',
      },
    ],
    steps: [
      // --- L1 STEP 1: NERNST EQUATION ---
      {
        id: 'step-l1-1',
        fidelity: 'L1',
        stepNumber: 1,
        title: {
          en: 'Half-cell Nernst equation — reversible potentials (E_an,eq, E_cat,eq, E_rev) & humid-air p_O2',
          pl: 'Równanie Nernsta półogniw — potencjały równowagowe (E_an,eq, E_cat,eq, E_rev) i ciśnienie p_O2',
        },
        shortLabel: { en: '1. Nernst & E_rev', pl: '1. Równanie Nernsta' },
        whatIsCalculated: {
          en: 'Computes the humidified oxygen partial pressure p_O2 [Pa], anodic equilibrium potential E_an,eq [V vs SHE], cathodic 4e⁻ ORR equilibrium potential E_cat,eq [V vs SHE], maximum reversible cell EMF E_rev = max(0, E_cat,eq − E_an,eq), and Ag/AgCl reference offsets.',
          pl: 'Wylicza ciśnienie cząstkowe tlenu po nawilżeniu p_O2 [Pa], równowagowy potencjał anody E_an,eq [V vs SHE], równowagowy potencjał katody (4e⁻ ORR) E_cat,eq [V vs SHE], maksymalną odwracalną SEM ogniwa E_rev = max(0, E_cat,eq − E_an,eq) oraz przeliczenie względem elektrody odniesienia Ag/AgCl.',
        },
        formulaLines: [
          'p_sat(T) = 611.21 · exp[(18.678 − T_C/234.5) · (T_C / (257.14 + T_C))]   [Pa]   (Buck/Tetens)',
          'p_O2 = y_O2 · (P_atm − RH · p_sat(T))   [Pa]',
          'E°_an(T) = E°_an(298.15 K) + (dE°_an/dT) · (T − 298.15)',
          'E_an,eq = E°_an(T) − (m/n)·(ln(10)·R·T/F)·pH_a − (R·T/(n·F))·[ln(Q_ref) + ln(max(S, S_floor)/S_ref)] + (R·T/(n·F))·[ν_DIC·ln(α_1(pH_a, T)/α_1,ref) − ln(α_sub(pH_a)/α_sub,ref)]',
          'α_1(pH, T) = 1 / (1 + 10^(pK_a1(T) − pH) + 10^(pH − pK_a2(T)))   (Harned & Davis 1943; Harned & Scholes 1941)',
          'E_cat,eq = [E°_ORR(298.15 K) + (dE°_ORR/dT)·(T − 298.15)] − (ln(10)·R·T/F)·pH_c + (R·T/(4·F))·ln(max(p_O2/P_atm, 10⁻⁶))',
          'E_rev = max(0, E_cat,eq − E_an,eq),    E_Ag/AgCl(T) = 0.197 − 6.6×10⁻⁴·(T − 298.15)',
        ],
        assumptionsNote: {
          en: 'Single-chamber Air-Cathode enforces pH_c = pH_a; fermentable glucose automatically uses the acetate couple unless the microbe supports direct glucose oxidation (Rhodoferax T118); incomplete lactate oxidizers (Shewanella / Desulfovibrio) route lactate via the 4e⁻ lactate → acetate couple with 2-pool COD accounting. Continuous aqueous CO₂(aq)/HCO₃⁻/CO₃²⁻ and weak-acid speciation are modeled identically in L1 and L2; 2e⁻ peroxide ORR remains open (#27).',
          pl: 'Jednokomorowe MFC z katodą powietrzną wymusza pH_c = pH_a; fermentowalna glukoza automatycznie korzysta z pary octanowej (chyba że wybrano Rhodoferax T118); organizmy niepełnie utleniające mleczan (Shewanella / Desulfovibrio) używają pary 4e⁻ mleczan → octan z 2-pulowym bilansem ChZT. Ciągła wodna specjacja CO₂(aq)/HCO₃⁻/CO₃²⁻ i dysocjacja kwasów są modelowane identycznie w L1 i L2; ścieżka 2e⁻ H₂O₂ pozostaje otwarta (#27).',
        },
        paramOrigins: [
          {
            symbol: 'R',
            name: { en: 'Universal gas constant', pl: 'Uniwersalna stała gazowa' },
            value: { en: String(PHYSICAL_CONSTANTS.GAS_CONSTANT), pl: String(PHYSICAL_CONSTANTS.GAS_CONSTANT).replace('.', ',') },
            unit: 'J/(mol·K)',
            sourceKind: 'physical_constant',
            originDetail: {
              en: 'Exact fundamental SI constant (CODATA 2018).',
              pl: 'Dokładna stała fundamentalna układu SI (CODATA 2018).',
            },
            targetAnchor: 'const-gas-constant',
            citationId: 'codata2018',
          },
          {
            symbol: 'F',
            name: { en: 'Faraday constant', pl: 'Stała Faradaya' },
            value: { en: String(PHYSICAL_CONSTANTS.FARADAY), pl: String(PHYSICAL_CONSTANTS.FARADAY).replace('.', ',') },
            unit: 'C/mol',
            sourceKind: 'physical_constant',
            originDetail: {
              en: 'Exact fundamental SI constant (CODATA 2018): charge per mole of electrons.',
              pl: 'Dokładna stała fundamentalna układu SI (CODATA 2018): ładunek 1 mola elektronów.',
            },
            targetAnchor: 'const-faraday',
            citationId: 'codata2018',
          },
          {
            symbol: 'P_atm',
            name: { en: 'Standard atmospheric pressure', pl: 'Ciśnienie atmosferyczne odniesienia' },
            value: { en: String(PHYSICAL_CONSTANTS.STANDARD_ATM_PA), pl: '101 325' },
            unit: 'Pa',
            sourceKind: 'physical_constant',
            originDetail: {
              en: 'Standard 1 atm reference pressure used for humidified air p_O2.',
              pl: 'Standardowe ciśnienie 1 atm używane do wyznaczenia p_O2 powietrza.',
            },
            targetAnchor: 'const-standard-atm',
          },
          {
            symbol: 'T',
            name: { en: 'Operating temperature', pl: 'Temperatura pracy reaktora' },
            value: { en: `${PRESET_TEMP_C} °C (${AIR_CATHODE_MFC_PRESET.temperatureK} K)`, pl: `${PRESET_TEMP_C} °C (${fmt(AIR_CATHODE_MFC_PRESET.temperatureK, 5).pl} K)` },
            unit: 'K',
            sourceKind: 'user_control',
            originDetail: {
              en: 'Set by the user via the Temperature slider (domain 0–70 °C / 273.15–343.15 K).',
              pl: 'Ustawiana przez użytkownika suwakiem Temperatura (dziedzina 0–70 °C / 273,15–343,15 K).',
            },
            targetAnchor: 'param-temperature-k',
          },
          {
            symbol: 'pH_a, pH_c',
            name: { en: 'Anolyte & catholyte pH', pl: 'pH anolitu i katolitu' },
            value: { en: `${AIR_CATHODE_MFC_PRESET.ph.toFixed(1)}`, pl: `${fmt(AIR_CATHODE_MFC_PRESET.ph, 2).pl}` },
            unit: '1',
            sourceKind: 'user_control',
            originDetail: {
              en: 'Set by the user via the pH slider (single-chamber Air-Cathode locks pH_c = pH_a; H-Cell allows separate pH_c).',
              pl: 'Ustawiane suwakiem pH przez użytkownika (w katodzie powietrznej pH_c = pH_a; w H-Cell można zadać osobne pH_c).',
            },
            targetAnchor: 'param-ph',
          },
          {
            symbol: 'S',
            name: { en: 'Biodegradable substrate concentration (COD)', pl: 'Stężenie biodegradowalnego substratu (ChZT)' },
            value: { en: `${AIR_CATHODE_MFC_PRESET.initialCodKgPerM3.toFixed(1)} (1000 mg/L)`, pl: `${fmt(AIR_CATHODE_MFC_PRESET.initialCodKgPerM3, 2).pl} (1000 mg/L)` },
            unit: 'kg ChZT/m³',
            sourceKind: 'user_control',
            originDetail: {
              en: 'Set by the user via the Initial COD control in Band 1; evolves dynamically via mass-balance ODE in Band 2.',
              pl: 'Ustawiane przez użytkownika w Paśmie 1 (Początkowe ChZT); w Paśmie 2 zmienia się dynamicznie z bilansu masy.',
            },
            targetAnchor: 'param-substrate-type',
          },
          {
            symbol: 'y_O2, RH',
            name: { en: 'Air-side dry O₂ mole fraction & relative humidity', pl: 'Ułamek molowy O₂ w powietrzu i wilgotność względna RH' },
            value: { en: `y_O2 = ${PRESET_YO2}, RH = ${PRESET_RH_PCT}%`, pl: `y_O2 = ${fmt(PRESET_YO2, 4).pl}, RH = ${PRESET_RH_PCT}%` },
            unit: '1, %',
            sourceKind: 'user_control',
            originDetail: {
              en: 'Configurable air-side cathode gas composition & humidity (default ambient dry air 20.95% O₂, 50% RH).',
              pl: 'Konfigurowalne warunki gazu po stronie katody powietrznej (domyślnie powietrze 20,95% O₂ i 50% RH).',
            },
            targetAnchor: 'const-ambient-o2',
          },
          {
            symbol: 'E°_an, dE°_an/dT, m/n, n',
            name: { en: 'Anodic substrate thermodynamic couple (acetate default)', pl: 'Parametry termodynamiczne pary anodowej (domyślnie octan)' },
            value: {
              en: `E° = ${ACETATE.e0She25CV} V, dE°/dT = −4.39×10⁻⁴ V/K, E_ref = ${ACETATE.eRefPh7She25CV} V, m/n = 9/8, n = ${ACETATE.electronsPerMol}`,
              pl: `E° = ${fmt(ACETATE.e0She25CV, 3).pl} V, dE°/dT = −4,39×10⁻⁴ V/K, E_ref = ${fmt(ACETATE.eRefPh7She25CV, 3).pl} V, m/n = 9/8, n = ${ACETATE.electronsPerMol}`,
            },
            unit: 'V vs SHE, V/K',
            sourceKind: 'literature',
            originDetail: {
              en: 'Taken from Logan et al. (2006) ES&T & NIST S° tables (lactate/glucose couples from Thauer et al. 1977); selected automatically from the user’s substrate & microbe choice.',
              pl: 'Przyjęte z literatury: Logan i in. (2006) ES&T oraz tablic NIST S° (mleczan/glukoza z Thauer i in. 1977); dobierane automatycznie według wybranego substratu i mikroorganizmu.',
            },
            targetAnchor: 'const-e0-acetate',
            citationId: 'logan2006',
          },
          {
            symbol: 'E°_ORR, dE°_ORR/dT',
            name: { en: 'Standard 4e⁻ ORR cathode potential & thermal slope', pl: 'Standardowy potencjał 4e⁻ ORR katody i współczynnik temperaturowy' },
            value: {
              en: `${PHYSICAL_CONSTANTS.E0_ORR_SHE_25C_V} V, −8.46×10⁻⁴ V/K`,
              pl: `${fmt(PHYSICAL_CONSTANTS.E0_ORR_SHE_25C_V, 4).pl} V, −8,46×10⁻⁴ V/K`,
            },
            unit: 'V vs SHE, V/K',
            sourceKind: 'literature',
            originDetail: {
              en: 'Standard thermodynamic 4e⁻ O₂/H₂O half-cell reduction potential (Bard & Faulkner 2001; Logan et al. 2006).',
              pl: 'Standardowy termodynamiczny potencjał 4-elektronowej redukcji O₂/H₂O (Bard & Faulkner 2001; Logan i in. 2006).',
            },
            targetAnchor: 'const-e0-orr',
            citationId: 'bard_faulkner2001',
            defectIssue: 27,
          },
          {
            symbol: 'S_floor, S_ref',
            name: { en: 'Nernst substrate floor & reference COD scale', pl: 'Dolna granica numeryczna S_floor i stężenie odniesienia S_ref' },
            value: {
              en: `S_floor = 10⁻⁶, S_ref = ${PHYSICAL_CONSTANTS.NERNST_SUBSTRATE_REF_COD_KG_PER_M3.toFixed(1)}`,
              pl: `S_floor = 10⁻⁶, S_ref = ${fmt(PHYSICAL_CONSTANTS.NERNST_SUBSTRATE_REF_COD_KG_PER_M3, 2).pl}`,
            },
            unit: 'kg/m³',
            sourceKind: 'model_assumption',
            originDetail: {
              en: 'Numerical floor prevents ln(0) = −∞ when COD is depleted (emits substrate_depleted_nernst_floor warning; not a measured abiotic OCV).',
              pl: 'Numeryczna granica dolna zapobiega osobliwości ln(0) = −∞ po wyczerpaniu ChZT (emituje ostrzeżenie substrate_depleted_nernst_floor; nie jest zmierzonym abiotycznym OCV).',
            },
            targetAnchor: 'const-nernst-sfloor',
          },
        ],
        liveResultKey: 'l1-nernst',
        equationAnchor: 'eq-nernst',
        codeLocator: { file: 'src/simulation/engine.ts', symbol: 'computeHalfCellThermodynamics' },
      },

      // --- L1 STEP 2: CONDUCTIVITY, SEPARATOR & OHMIC BREAKDOWN ---
      {
        id: 'step-l1-2',
        fidelity: 'L1',
        stepNumber: 2,
        title: {
          en: 'Electrolyte conductivity σ_eff(T), separator law & ohmic resistance breakdown (R_ohmic)',
          pl: 'Przewodność elektrolitu σ_eff(T), prawo separatora i rozkład rezystancji omowej (R_ohmic)',
        },
        shortLabel: { en: '2. Ohmic & separator', pl: '2. Rezystancja omowa' },
        whatIsCalculated: {
          en: 'Computes temperature-adjusted electrolyte conductivity σ_eff(T) [S/m], separator ASR(L) and O₂ permeability k_O2(L), and sums the four physical ohmic terms: electrolyte, membrane, electrodes, and contacts.',
          pl: 'Wylicza przewodność elektrolitu w temperaturze pracy σ_eff(T) [S/m], opór powierzchniowy ASR(L) i przenikalność O₂ separatora oraz sumuje cztery składniki rezystancji omowej: elektrolit, membranę, elektrody i styki.',
        },
        formulaLines: [
          'σ_eff(T) = σ_in · exp[−(E_a,σ / R)·(1/T − 1/298.15)]   (if basis = "reference_25C")',
          'Dense IEM:  ASR_25(L) = ASR_ref·[φ + (1 − φ)·(L / L_ref)],   R_mem = ASR_25(L) / (f_Arr(T, E_a,mem) · A_mem)',
          'Porous ceramic:  ASR(L, σ_eff) = L·τ / (ε·σ_eff(T)),   R_mem = L·τ / (ε·σ_eff(T)·A_mem)   (zero E_a,mem double-counting)',
          'R_elec = (f_bridge · d_ac) / (σ_eff(T) · √(A_a · A_c)),   k_O2(L) = k_O2,ref · (L_ref / L)',
          'R_Ω = R_elec + R_mem + R_electrodes + R_contacts   (distinct from R_app = (E_rev−V)/I and R_diff = −dV/dI)',
        ],
        assumptionsNote: {
          en: '1D uniform current-line geometry approximation routed through resolveReactorGeometry and resolveMembraneSeparator (min liquid gap 1.0 mm, zero silent 3 mm floor; porous ceramic uses σ_eff(T) directly per Behera & Ghangrekar 2011 / Winfield et al. 2013). Does not model neutral-pH Na⁺/K⁺ cation competition or transmembrane pH-splitting power drop (#26).',
          pl: 'Jednowymiarowe przybliżenie równomiernych linii prądu przez resolveReactorGeometry i resolveMembraneSeparator (min. szczelina cieczy 1,0 mm bez cichej podłogi 3 mm; porowata ceramika używa bezpośrednio σ_eff(T) wg Behera i Ghangrekar 2011 / Winfield i in. 2013). Nie modeluje konkurencji kationów ani rozszczepienia pH na membranie (#26).',
        },
        paramOrigins: [
          {
            symbol: 'σ_in, d_ac, A_a, A_c, L_mem',
            name: { en: 'Electrolyte conductivity, spacing, areas & separator choice', pl: 'Przewodność elektrolitu, rozstaw, powierzchnie i wybór separatora' },
            value: {
              en: `σ = ${AIR_CATHODE_MFC_PRESET.electrolyteConductivitySPerM} S/m, d = ${PRESET_GAP_CM} cm, A = ${PRESET_AREA_CM2} cm², membraneless`,
              pl: `σ = ${fmt(AIR_CATHODE_MFC_PRESET.electrolyteConductivitySPerM, 3).pl} S/m, d = ${PRESET_GAP_CM} cm, A = ${PRESET_AREA_CM2} cm², bez membrany`,
            },
            unit: 'S/m, m, m²',
            sourceKind: 'user_control',
            originDetail: {
              en: 'Set by the user in the operating conditions, geometry, and separator controls.',
              pl: 'Ustawiane przez użytkownika w panelu warunków pracy, geometrii i wyboru separatora.',
            },
            targetAnchor: 'param-geometry-areas-spacing',
          },
          {
            symbol: 'E_a,σ, E_a,mem',
            name: { en: 'Ionic mobility activation energies', pl: 'Energie aktywacji przewodności jonowej' },
            value: {
              en: `E_a,σ = ${PHYSICAL_CONSTANTS.EA_CONDUCTIVITY_J_PER_MOL} (+2.03%/K), E_a,mem = ${PHYSICAL_CONSTANTS.EA_MEMBRANE_IONIC_J_PER_MOL}`,
              pl: `E_a,σ = ${PHYSICAL_CONSTANTS.EA_CONDUCTIVITY_J_PER_MOL} (+2,03%/K), E_a,mem = ${PHYSICAL_CONSTANTS.EA_MEMBRANE_IONIC_J_PER_MOL}`,
            },
            unit: 'J/mol',
            sourceKind: 'literature',
            originDetail: {
              en: 'Literature range for aqueous PBS / wastewater conductivity (12–18 kJ/mol) and hydrated ion-exchange membranes (10–16 kJ/mol).',
              pl: 'Zakres literaturowy dla wodnych buforów PBS/ścieków (12–18 kJ/mol) i uwodnionych membran jonowymiennych (10–16 kJ/mol).',
            },
            targetAnchor: 'const-ea-conductivity',
          },
          {
            symbol: 'ASR_an, ASR_cat, ASR_gdl, ASR_mem',
            name: { en: 'Electrode, GDL & membrane area-specific resistances', pl: 'Powierzchniowe rezystancje elektrod, GDL i membrany' },
            value: { en: 'from selected catalog records', pl: 'z wybranych rekordów katalogowych' },
            unit: 'Ω·m²',
            sourceKind: 'literature',
            originDetail: {
              en: 'Read from typed catalogs (verified primary Kim et al. 2007 & Volkov et al. 2021 values for membranes; vendor/literature ranges for electrodes).',
              pl: 'Pobierane z typowanych katalogów (zweryfikowane wartości pierwotne Kim i in. 2007 i Volkov i in. 2021 dla membran; zakresy literaturowe dla elektrod).',
            },
            targetAnchor: 'cat-group-membranes',
            citationId: 'kim2007',
          },
          {
            symbol: 'f_bridge, R_contacts, φ',
            name: { en: 'Constriction factor, wiring contacts & separator interfacial share', pl: 'Współczynnik przewężenia, opór styków i udział międzyfazowy φ' },
            value: {
              en: 'f_bridge = 1.05 (Air) / 2.2 (H-Cell), R_contacts = 8 / 12 Ω, φ_Nafion = 0.96',
              pl: 'f_bridge = 1,05 (powietrzna) / 2,2 (H-Cell), R_contacts = 8 / 12 Ω, φ_Nafion = 0,96',
            },
            unit: '1, Ω, 1',
            sourceKind: 'model_assumption',
            originDetail: {
              en: 'Illustrative geometry & clip-contact assumptions (R_contacts can be overridden in Research Mode via cathode.contactResistanceOhm).',
              pl: 'Poglądowe założenia geometryczne i oporu zacisków (R_contacts można nadpisać w trybie badawczym przez cathode.contactResistanceOhm).',
            },
            targetAnchor: 'eq-ohmic-breakdown',
            defectIssue: 26,
          },
        ],
        liveResultKey: 'l1-ohmic',
        equationAnchor: 'eq-ohmic-breakdown',
        codeLocator: { file: 'src/simulation/engine.ts', symbol: 'computeOhmicBreakdown / resolveMembraneSeparator' },
      },

      // --- L1 STEP 3: CATHODE O2 TRANSPORT (GDL + CROSSOVER) ---
      {
        id: 'step-l1-3',
        fidelity: 'L1',
        stepNumber: 3,
        title: {
          en: 'Two-film cathode O₂ mass transfer — limiting current j_lim,O2 & decoupled parasitic crossover',
          pl: 'Dwustrefowy transport masy O₂ w katodzie — prąd graniczny j_lim,O2 i pasożytnicza dyfuzja O₂',
        },
        shortLabel: { en: '3. GDL O₂ transport', pl: '3. Transport O₂ (GDL)' },
        whatIsCalculated: {
          en: 'Computes Henry O₂ solubility C_O2,sat [mol/m³], gas-phase GDL resistance H_cc·R_gas and wetted liquid-film resistance R_liq, cathode O₂ limiting current density j_lim,O2 [A/m²], and a strictly separate parasitic O₂ crossover conductance k_O2,cross into the anode.',
          pl: 'Wylicza rozpuszczalność O₂ (stała Henry’ego) C_O2,sat [mol/m³], opór gazowy GDL H_cc·R_gas i opór warstwy ciekłej R_liq, gęstość prądu granicznego katody j_lim,O2 [A/m²] oraz ściśle odrębną przewodność pasożytniczego przenikania O₂ do anody k_O2,cross.',
        },
        formulaLines: [
          'D_eff,gdl = D_O2,air(T) · (ε_gdl / τ_gdl) · (1 − s_w)^2.5',
          'H_cp(T) = 1.246×10⁻⁵ · exp[1500·(1/T − 1/298.15)],   H_cc = H_cp·R·T,   C_O2,sat = H_cp·p_O2',
          'R_liq = δ_cl / (0.3·D_O2,w(T)) + (0.35·s_w²·L_gdl) / (D_O2,w(T)·ε_gdl/τ_gdl)',
          'k_O2,ORR = 1 / (H_cc·L_gdl/D_eff,gdl + R_liq),   j_lim,O2 = 4 · F · k_O2,ORR · C_O2,sat',
        ],
        assumptionsNote: {
          en: 'Known open defect (#44): static catalog s_w (0.10 for 0-DL < 0.12 for 4-DL) omits hydrostatic weeping and flooding on bare 0-DL cloth, predicting higher power on 0-DL than 4-DL (opposite to Cheng et al. 2006).',
          pl: 'Znany otwarty defekt (#44): statyczne katalogowe s_w (0,10 dla 0-DL < 0,12 dla 4-DL) pomija przeciekanie hydrostatyczne i zalewanie gołej tkaniny 0-DL, przez co symulacja przewiduje wyższą moc dla 0-DL niż 4-DL (odwrotnie niż u Chenga i in. 2006).',
        },
        paramOrigins: [
          {
            symbol: 'p_O2',
            name: { en: 'Humidified air-side O₂ partial pressure', pl: 'Ciśnienie cząstkowe O₂ po nawilżeniu' },
            value: { en: 'from Step 1', pl: 'z Kroku 1' },
            unit: 'Pa',
            sourceKind: 'derived_step',
            originDetail: {
              en: 'Computed from y_O2, RH, and Buck/Tetens water vapor pressure in Step 1.',
              pl: 'Wyliczone w Kroku 1 z y_O2, RH i prężności pary wodnej Bucka/Tetensa.',
            },
            targetAnchor: 'step-l1-1',
          },
          {
            symbol: 'GDL (L_gdl, ε_gdl, τ_gdl)',
            name: { en: 'Selected GDL thickness, porosity & tortuosity', pl: 'Wybrana warstwa GDL: grubość, porowatość i krętość' },
            value: {
              en: `PTFE 4-DL: L = ${Math.round(PRESET_GDL_THICK_UM)} µm, ε = ${fmt(PRESET_GDL_EPS, 2).en}, τ = ${fmt(PRESET_GDL_TAU, 2).en}`,
              pl: `PTFE 4-DL: L = ${Math.round(PRESET_GDL_THICK_UM)} µm, ε = ${fmt(PRESET_GDL_EPS, 2).pl}, τ = ${fmt(PRESET_GDL_TAU, 2).pl}`,
            },
            unit: 'm, 1, 1',
            sourceKind: 'literature',
            originDetail: {
              en: 'User picks the GDL architecture; structural properties & measured k_O2 come from the GDL catalog (Cheng et al. 2006, Dong et al. 2012; overridable via gdl.*).',
              pl: 'Użytkownik wybiera typ GDL; właściwości porów i zmierzone k_O2 pochodzą z katalogu GDL (Cheng i in. 2006, Dong i in. 2012; nadpisywalne przez gdl.*).',
            },
            targetAnchor: 'cat-group-gdls',
            citationId: 'cheng2006_gdl',
          },
          {
            symbol: 'H_cp(T), D_O2,air, D_O2,w',
            name: { en: 'Henry O₂ solubility & gas/water O₂ diffusivities', pl: 'Stała Henry’ego dla O₂ oraz dyfuzyjności O₂ w powietrzu i wodzie' },
            value: { en: 'H_cp(25 °C) = 1.246×10⁻⁵, ΔH/R = 1500 K', pl: 'H_cp(25 °C) = 1,246×10⁻⁵, ΔH/R = 1500 K' },
            unit: 'mol/(m³·Pa), m²/s',
            sourceKind: 'literature',
            originDetail: {
              en: 'Sander (2015) Henry’s law compilation and standard Chapman–Enskog / Wilke–Chang O₂ diffusivity correlations.',
              pl: 'Kompilacja prawa Henry’ego Sander (2015) oraz standardowe korelacje dyfuzyjności O₂ w powietrzu i wodzie.',
            },
            targetAnchor: 'eq-gdl-transport',
            citationId: 'sander2015',
          },
          {
            symbol: 's_w, δ_cl, exp 2.5, 0.35',
            name: { en: 'Static pore water saturation, wetted film & flooding weights', pl: 'Statyczne nasycenie wodą s_w, warstwa zwilżona δ_cl i wagi zalewania' },
            value: {
              en: `s_w = ${fmt(PRESET_GDL_SW, 2).en}, δ_cl = ${fmt(PRESET_GDL_CL_UM, 2).en} µm`,
              pl: `s_w = ${fmt(PRESET_GDL_SW, 2).pl}, δ_cl = ${fmt(PRESET_GDL_CL_UM, 2).pl} µm`,
            },
            unit: '1, m',
            sourceKind: 'model_assumption',
            originDetail: {
              en: 'Static illustrative catalog constants (Millington–Quirk saturation exponent 2.5; flooded intrusion factor 0.35; overridable in Research Mode).',
              pl: 'Statyczne poglądowe stałe katalogowe (wykładnik Millingtona–Quirka 2,5; współczynnik zalania 0,35; nadpisywalne w trybie badawczym).',
            },
            targetAnchor: 'eq-gdl-transport',
            citationId: 'millington_quirk1961',
            defectIssue: 44,
          },
        ],
        liveResultKey: 'l1-gdl',
        equationAnchor: 'eq-gdl-transport',
        codeLocator: { file: 'src/simulation/engine.ts', symbol: 'computeCathodeO2Transport' },
      },

      // --- L1 STEP 4: BUTLER-VOLMER KINETICS ---
      {
        id: 'step-l1-4',
        fidelity: 'L1',
        stepNumber: 4,
        title: {
          en: 'Asymmetric Butler–Volmer kinetics (n_rds = 1) & cathode concentration overpotential',
          pl: 'Niesymetryczna kinetyka Butlera–Volmera (n_rds = 1) i nadpotencjał stężeniowy katody',
        },
        shortLabel: { en: '4. Butler–Volmer', pl: '4. Butler–Volmer' },
        whatIsCalculated: {
          en: 'Inverts the asymmetric single-electron Butler–Volmer equation for any trial current I to obtain cathode activation loss η_act,c(I), cathode concentration loss η_conc,c(I), anode activation loss η_act,a(I), and Tafel slope b_c(T) [mV/dec].',
          pl: 'Odwraca niesymetryczne jednoelektronowe równanie Butlera–Volmera dla zadanego prądu I, wyznaczając nadpotencjał aktywacyjny katody η_act,c(I), stężeniowy η_conc,c(I), aktywacyjny anody η_act,a(I) oraz nachylenie Tafela b_c(T) [mV/dek].',
        },
        formulaLines: [
          'j = i_0,eff · [ exp(α · (F/(R·T)) · η) − exp(−(1 − α) · (F/(R·T)) · η) ]   (n_rds = 1)',
          'Coated cathode (parallel support + catalyst):   j_c(η_c) = j_sup(η_c) + f_load(L) · j_cat,ref(η_c)',
          'f_load(L) = [L / (L + L_half)] / [L_ref / (L_ref + L_half)],   b_c(T) = ln(10)·R·T / (α_c·F)',
          'η_conc,c = −(R·T / (α_c·F)) · ln(1 − min(0.999, j_c / j_lim,O2))',
          'i_0,an,eff(I) = i_0,an · f_bioAccess · (18.0 · f_Arr,an(T)) · [f_bio,act · max(0.05, α_acc) · max(10⁻⁴, f_sub) · f_act,mic · f_pH · f_O2,inh(I)]',
        ],
        assumptionsNote: {
          en: 'Uses n_rds = 1 so Tafel slopes stay physically realistic (~118 mV/dec at α = 0.5). Coated cathodes recover bare carbon-cloth support smoothly at loading L = 0. Note: substrate Monod kinetics enters biological electron supply I_supply,bio in Step 5, NOT i_0,an,eff.',
          pl: 'Przyjęcie n_rds = 1 daje fizycznie realistyczne nachylenia Tafela (~118 mV/dek dla α = 0,5). Katody powlekane gładko odtwarzają gołą tkaninę węglową przy L = 0. Uwaga: kinetyka Monoda substratu wchodzi do limitu biologicznego I_supply,bio w Kroku 5, a NIE do i_0,an,eff.',
        },
        paramOrigins: [
          {
            symbol: 'Anode, Cathode, L, Microbe, Treatment',
            name: { en: 'Selected electrodes, catalyst loading & microbial profile', pl: 'Wybrane elektrody, obciążenie katalizatora i mikroorganizm' },
            value: {
              en: `graphite-brush + heat-450, Pt/C L = ${PRESET_CAT_LOAD} mg/cm², Geobacter`,
              pl: `szczotka grafitowa + 450 °C, Pt/C L = ${fmt(PRESET_CAT_LOAD, 2).pl} mg/cm², Geobacter`,
            },
            unit: 'mg/cm²',
            sourceKind: 'user_control',
            originDetail: {
              en: 'Chosen by the user in the Material, Catalyst Loading, Treatment, and Microorganism selectors.',
              pl: 'Wybierane przez użytkownika w selektorach materiałów, obciążenia katalizatora, obróbki i mikroorganizmu.',
            },
            targetAnchor: 'param-materials-selection',
          },
          {
            symbol: 'i_0,cat, α_c, L_half, i_0,an, f_act,mic',
            name: { en: 'Exchange current densities, transfer coefficient & Pt half-loading', pl: 'Gęstości prądu wymiany, współczynnik przejścia α_c i L_half' },
            value: {
              en: `Pt/C L_half = ${fmt(PRESET_PT_HALF, 2).en} mg/cm²; catalog i_0 & α_c`,
              pl: `Pt/C L_half = ${fmt(PRESET_PT_HALF, 2).pl} mg/cm²; katalogowe i_0 i α_c`,
            },
            unit: 'A/m², 1, mg/cm²',
            sourceKind: 'literature',
            originDetail: {
              en: 'Drawn from typed cathode, anode, and microbe catalogs (e.g. Cheng et al. 2006 Pt loading curve; overridable via Research Mode).',
              pl: 'Pobierane z typowanych katalogów katod, anod i mikroorganizmów (m.in. krzywa obciążenia Pt Cheng i in. 2006; nadpisywalne w trybie badawczym).',
            },
            targetAnchor: 'cat-group-cathodes',
            citationId: 'cheng2006_pt_loading',
          },
          {
            symbol: 'j_lim,O2, p_O2',
            name: { en: 'Limiting O₂ current & air-side partial pressure', pl: 'Prąd graniczny O₂ i ciśnienie cząstkowe O₂' },
            value: { en: 'from Steps 1 & 3', pl: 'z Kroków 1 i 3' },
            unit: 'A/m², Pa',
            sourceKind: 'derived_step',
            originDetail: {
              en: 'p_O2 scales cathode i_0 by √(p_O2/p_O2,ref); j_lim,O2 governs concentration overpotential η_conc,c.',
              pl: 'p_O2 skaluje i_0 katody przez √(p_O2/p_O2,ref); j_lim,O2 wyznacza nadpotencjał stężeniowy η_conc,c.',
            },
            targetAnchor: 'step-l1-3',
          },
          {
            symbol: '18.0, f_bio,act, E_a,ORR, E_a,an',
            name: { en: 'Multi-layer biofilm i_0 factor, reference biofilm & kinetic Ea', pl: 'Mnożnik biofilmu (18,0), stan referencyjny i energie aktywacji' },
            value: {
              en: `18.0, f_bio,ref = ${fmt(DEVELOPED_REFERENCE_BIOMASS_FRACTION, 2).en} (~${REF_BIOFILM_UM} µm), E_a = ${PHYSICAL_CONSTANTS.EA_ORR_DEFAULT_J_PER_MOL} J/mol`,
              pl: `18,0; f_bio,ref = ${fmt(DEVELOPED_REFERENCE_BIOMASS_FRACTION, 2).pl} (~${REF_BIOFILM_UM} µm); E_a = ${PHYSICAL_CONSTANTS.EA_ORR_DEFAULT_J_PER_MOL} J/mol`,
            },
            unit: '1, J/mol',
            sourceKind: 'model_assumption',
            originDetail: {
              en: 'Illustrative conductive multi-layer biofilm scaling and apparent neutral-pH activation energies pending wet-lab calibration.',
              pl: 'Poglądowe skalowanie wielowarstwowego biofilmu przewodzącego oraz pozorne energie aktywacji w neutralnym pH do czasu kalibracji laboratoryjnej.',
            },
            targetAnchor: 'const-biofilm-i0-mult',
            citationId: 'bard_faulkner2001',
          },
        ],
        liveResultKey: 'l1-bv',
        equationAnchor: 'eq-butler-volmer',
        codeLocator: { file: 'src/simulation/constants.ts', symbol: 'Kinetics.invertAsymmetricButlerVolmer / invertParallelCathodeButlerVolmer' },
      },

      // --- L1 STEP 5: COUPLED OPERATING POINT ---
      {
        id: 'step-l1-5',
        fidelity: 'L1',
        stepNumber: 5,
        title: {
          en: 'Coupled Kirchhoff operating point (I, V_term, P) & voltage balance check',
          pl: 'Sprzężony punkt pracy Kirchhoffa (I, V_term, P) i kontrola bilansu napięć',
        },
        shortLabel: { en: '5. Operating point', pl: '5. Punkt pracy' },
        whatIsCalculated: {
          en: 'Solves one nonlinear scalar equation for the single physically consistent operating current I [A], terminal voltage V_term = I·R_ext, power P = V_term·I, power densities, and exact voltage balance residual r_V [V].',
          pl: 'Rozwiązuje jedno nieliniowe równanie dla jedynego spójnego fizycznie prądu roboczego I [A], napięcia V_term = I·R_ext, mocy P = V_term·I, gęstości mocy oraz dokładnego residuum bilansu napięć r_V [V].',
        },
        formulaLines: [
          'Find I ∈ [0, min(I_supply,bio, 0.999 · j_lim,O2 · A_c)] such that:',
          '  F(I) = E_rev − η_act,a(I) − η_act,c(I) − η_conc,c(I) − I · (R_ohmic + R_ext) = 0',
          'V_term = I · R_ext,   P = V_term · I,   r_V = E_rev − (V_term + η_act,a + η_act,c + η_ohmic + η_conc)',
        ],
        assumptionsNote: {
          en: 'Solved by monotone bisection + safeguarded Newton–Raphson to |F(I)| < 10⁻¹¹ V. At R_ext = ∞ (OCV), returns I = 0 and V_term = E_rev immediately.',
          pl: 'Rozwiązywane monotoniczną bisekcją + zabezpieczoną metodą Newtona–Raphsona do |F(I)| < 10⁻¹¹ V. Dla R_ext = ∞ (OCV) natychmiast zwraca I = 0 i V_term = E_rev.',
        },
        paramOrigins: [
          {
            symbol: 'R_ext',
            name: { en: 'External load resistance', pl: 'Obciążenie zewnętrzne' },
            value: { en: `${AIR_CATHODE_MFC_PRESET.externalResistanceOhm}`, pl: `${AIR_CATHODE_MFC_PRESET.externalResistanceOhm}` },
            unit: 'Ω',
            sourceKind: 'user_control',
            originDetail: {
              en: 'User-controlled external resistor load (or Open Circuit toggle).',
              pl: 'Rezystancja obciążenia zewnętrznego ustawiana przez użytkownika (lub tryb OCV).',
            },
            targetAnchor: 'param-external-resistance',
          },
          {
            symbol: 'E_rev, R_ohmic, j_lim,O2, η(I)',
            name: { en: 'All coupled half-cell & transport terms', pl: 'Wszystkie sprzężone składowe półogniw i transportu' },
            value: { en: 'from Steps 1–4', pl: 'z Kroków 1–4' },
            unit: 'V, Ω, A/m²',
            sourceKind: 'derived_step',
            originDetail: {
              en: 'Combined simultaneously in a single Kirchhoff voltage equation with zero double counting.',
              pl: 'Połączone jednocześnie w jednym równaniu bilansu napięć Kirchhoffa bez podwójnego liczenia strat.',
            },
            targetAnchor: 'step-l1-4',
          },
          {
            symbol: 'q_max, K_S, Y',
            name: { en: 'Max electrogenic COD uptake, Monod half-saturation & biomass yield', pl: 'Maks. pobór ChZT q_max, stała Monoda K_S i plon Y' },
            value: {
              en: `q_max = ${fmt(PHYSICAL_CONSTANTS.DEFAULT_ELECTROGENIC_QMAX_PER_S, 2).en} s⁻¹, K_S = ${AIR_CATHODE_MFC_PRESET.halfSaturationCodKgPerM3} kg/m³, Y = ${AIR_CATHODE_MFC_PRESET.biomassYield}`,
              pl: `q_max = ${fmt(PHYSICAL_CONSTANTS.DEFAULT_ELECTROGENIC_QMAX_PER_S, 2).pl} s⁻¹, K_S = ${fmt(AIR_CATHODE_MFC_PRESET.halfSaturationCodKgPerM3, 2).pl} kg/m³, Y = ${fmt(AIR_CATHODE_MFC_PRESET.biomassYield, 2).pl}`,
            },
            unit: 's⁻¹, kg/m³, 1',
            sourceKind: 'literature',
            originDetail: {
              en: 'q_max follows Marcus et al. (2007) scale (~32.8 d⁻¹); K_S and Y are configurable bio-kinetic defaults.',
              pl: 'q_max odpowiada skali Marcus i in. (2007) (~32,8 d⁻¹); K_S i Y są konfigurowalnymi parametrami biokinetycznymi.',
            },
            targetAnchor: 'const-default-qmax',
            citationId: 'marcus2007',
          },
          {
            symbol: '0.999, tol 10⁻¹¹ V',
            name: { en: 'Transport plateau cap & solver tolerance', pl: 'Górna granica plateau transportu i tolerancja solvera' },
            value: { en: '0.999 · I_lim,O2; tol = 10⁻¹¹ V', pl: '0,999 · I_lim,O2; tol = 10⁻¹¹ V' },
            unit: '1, V',
            sourceKind: 'model_assumption',
            originDetail: {
              en: 'Prevents ln(0) singularity in η_conc,c while enforcing tight voltage conservation.',
              pl: 'Zapobiega osobliwości ln(0) w η_conc,c przy zachowaniu ścisłego bilansu napięć.',
            },
            targetAnchor: 'eq-l1-operating-point',
          },
        ],
        liveResultKey: 'l1-operating',
        equationAnchor: 'eq-l1-operating-point',
        codeLocator: { file: 'src/simulation/engine.ts', symbol: 'evaluateCircuit (L1 branch)' },
      },

      // --- L1 STEP 6: 3-PATHWAY COD, CE & 4-STATE BIOFILM ODE ---
      {
        id: 'step-l1-6',
        fidelity: 'L1',
        stepNumber: 6,
        title: {
          en: 'Closed 3-pathway COD mass balance, Coulombic efficiency (CE) & 4-state biofilm dynamics',
          pl: 'Zamknięty 3-ścieżkowy bilans masy ChZT, sprawność kulombowska (CE) i dynamika biofilmu',
        },
        shortLabel: { en: '6. COD, CE & biofilm', pl: '6. ChZT, CE i biofilm' },
        whatIsCalculated: {
          en: 'Partitions total COD removal into three disjoint sinks (electrogenic faradaic + growth, aerobic O₂ crossover, and competing anaerobic fermentation/methanogenesis), yielding instantaneous CE_inst, biofilm thickness δ_b, and RK4 time trajectories in Band 2.',
          pl: 'Rozdziela całkowite usuwanie ChZT na trzy rozłączne ścieżki (elektrogenną faradajowską + wzrost, tlenową z dyfuzji O₂ oraz konkurencyjną fermentację/metanogenezę), wyznaczając chwilowe CE_inst, grubość biofilmu δ_b oraz trajektorie czasowe RK4 w Paśmie 2.',
        },
        formulaLines: [
          'ṁ_1,far = M_O2 · I / (4 · F),   ṁ_1,elec = ṁ_1,far / (1 − y_eff),   ṁ_1,growth = ṁ_1,elec · y_eff',
          'ṁ_2,aer = min(r_aer,cap, M_O2 · k_O2,cross · A_c · C_O2,cat,surf),   ṁ_3,nonEET = k_nonEET · X · V · S/(K_S + S)',
          'ṁ_COD,tot = ṁ_1,elec + ṁ_2,aer + ṁ_3,nonEET,   CE_inst = ṁ_1,far / ṁ_COD,tot   (CE_inst + Y_inst ≤ 1)',
          'V_liq · dS/dt = Q·(S_in − S) − ṁ_COD,tot,   δ_b = (X_bio,act + X_bio,inact) / ρ_bio',
        ],
        assumptionsNote: {
          en: 'Every kg of COD removed is strictly conserved across the 3 pathways (eliminating CE > 100%). Band 2 offers three startup profiles: fresh (~' +
            `${FRESH_THICK_UM} µm), partial (~${PARTIAL_THICK_UM} µm), and mature (~${REF_BIOFILM_UM} µm). Dynamic bulk pH drift and soluble VFA intermediates are not modeled.`,
          pl: 'Każdy usunięty kg ChZT jest ściśle zachowany w 3 ścieżkach (wyklucza to błąd CE > 100%). Pasmo 2 oferuje trzy profile startowe: świeży (~' +
            `${fmt(FRESH_THICK_UM, 2).pl} µm), częściowy (~${PARTIAL_THICK_UM} µm) i dojrzały (~${REF_BIOFILM_UM} µm). Dynamiczny dryf pH oraz pośrednie LKT nie są modelowane.`,
        },
        paramOrigins: [
          {
            symbol: 'M_O2, F, n_O2',
            name: { en: 'O₂ molar mass & Faraday charge equivalence', pl: 'Masa molowa O₂ i równoważność ładunkowa Faradaya' },
            value: { en: `${PHYSICAL_CONSTANTS.MOLAR_MASS_O2_KG} kg/mol, 4 e⁻/O₂`, pl: `${fmt(PHYSICAL_CONSTANTS.MOLAR_MASS_O2_KG, 2).pl} kg/mol, 4 e⁻/O₂` },
            unit: 'kg/mol',
            sourceKind: 'physical_constant',
            originDetail: {
              en: 'Exact stoichiometric COD-to-charge conversion: 1 mol O₂ (32 g COD) = 4·F coulombs.',
              pl: 'Dokładna stechiometryczna konwersja ChZT na ładunek: 1 mol O₂ (32 g ChZT) = 4·F kulombów.',
            },
            targetAnchor: 'const-molar-mass-o2',
            citationId: 'logan2006',
          },
          {
            symbol: 'I, k_O2,cross',
            name: { en: 'Operating current & parasitic O₂ crossover conductance', pl: 'Prąd roboczy i przewodność pasożytniczej dyfuzji O₂' },
            value: { en: 'from Steps 3 & 5', pl: 'z Kroków 3 i 5' },
            unit: 'A, m/s',
            sourceKind: 'derived_step',
            originDetail: {
              en: 'At OCV (I = 0), electrogenic COD flux drops to 0 while aerobic crossover & fermentation continue consuming substrate.',
              pl: 'W OCV (I = 0) ścieżka elektrogenna spada do 0, ale dyfuzja O₂ i fermentacja nadal zużywają substrat.',
            },
            targetAnchor: 'step-l1-5',
          },
          {
            symbol: 'ρ_bio',
            name: { en: 'Dry biofilm COD density', pl: 'Gęstość ChZT biofilmu' },
            value: { en: `${PHYSICAL_CONSTANTS.BIOFILM_DENSITY_KG_PER_M3.toFixed(0)} (range 30–50)`, pl: `${PHYSICAL_CONSTANTS.BIOFILM_DENSITY_KG_PER_M3.toFixed(0)} (zakres 30–50)` },
            unit: 'kg ChZT/m³',
            sourceKind: 'literature',
            originDetail: {
              en: 'Literature range from Marcus et al. (2007) converting attached biofilm mass [kg/m²] into physical thickness δ_b [m].',
              pl: 'Zakres literaturowy Marcus i in. (2007) przeliczający masę biofilmu [kg/m²] na jego fizyczną grubość δ_b [m].',
            },
            targetAnchor: 'const-biofilm-density',
            citationId: 'marcus2007',
          },
          {
            symbol: 'Q, S_in, inoculum',
            name: { en: 'Feed mode / flow rate & startup inoculum profile', pl: 'Tryb zasilania / przepływ Q i profil startowy inokulum' },
            value: { en: 'Batch (Q = 0) or continuous; fresh/partial/mature', pl: 'Okresowy (Q = 0) lub ciągły; świeży/częściowy/dojrzały' },
            unit: 'm³/s, kg/m³',
            sourceKind: 'user_control',
            originDetail: {
              en: 'Configured by the user in operating settings and Band 2 experiment setup.',
              pl: 'Konfigurowane przez użytkownika w warunkach pracy oraz ustawieniach Pasma 2.',
            },
            targetAnchor: 'param-bio-kinetics',
          },
          {
            symbol: 'Y_aer, Y_nonEET, f_inert',
            name: { en: 'Aerobic & competing yields and inert EPS retention fraction', pl: 'Plony tlenowy/beztlenowy i frakcja nieaktywnego EPS' },
            value: {
              en: `Y_aer = ${PHYSICAL_CONSTANTS.AEROBIC_HETEROTROPH_YIELD}, Y_nonEET = ${PHYSICAL_CONSTANTS.COMPETING_ANAEROBIC_YIELD}, f_inert = ${PHYSICAL_CONSTANTS.BIOFILM_INERT_DECAY_FRACTION}`,
              pl: `Y_aer = ${fmt(PHYSICAL_CONSTANTS.AEROBIC_HETEROTROPH_YIELD, 2).pl}, Y_nonEET = ${fmt(PHYSICAL_CONSTANTS.COMPETING_ANAEROBIC_YIELD, 2).pl}, f_inert = ${fmt(PHYSICAL_CONSTANTS.BIOFILM_INERT_DECAY_FRACTION, 2).pl}`,
            },
            unit: '1',
            sourceKind: 'model_assumption',
            originDetail: {
              en: 'Illustrative heterotrophic/fermentative stoichiometry and RK4 integration (with automatic 12-substep kink refinement).',
              pl: 'Poglądowe współczynniki stechiometryczne ścieżek bocznych oraz całkowanie RK4 (z automatycznym zagęszczaniem 12 podkroków).',
            },
            targetAnchor: 'const-y-aerobic',
            defectIssue: 43,
          },
        ],
        liveResultKey: 'l1-cod-biofilm',
        equationAnchor: 'eq-biofilm-ode',
        codeLocator: { file: 'src/simulation/engine.ts', symbol: 'stepSimulation / createDevelopedReferenceState' },
      },

      // --- L1 STEP 7: POLARIZATION & COUNTERFACTUAL LIMITING DIAGNOSIS ---
      {
        id: 'step-l1-7',
        fidelity: 'L1',
        stepNumber: 7,
        title: {
          en: 'Polarization curve & −10% counterfactual limiting-mechanism diagnosis',
          pl: 'Krzywa polaryzacji i kontrfaktyczna identyfikacja ograniczenia (−10%)',
        },
        shortLabel: { en: '7. Limiting diagnosis', pl: '7. Wąskie gardło' },
        whatIsCalculated: {
          en: 'Evaluates 48 log-spaced loads across [1 Ω, 1 MΩ] + OCV (filtering out no_feasible_solution) plus 26-step log₁₀(R) golden-section refinement to classify peakStatus and R_opt (null if boundary-unresolved), exposes distinct R_Ω / R_app / R_diff resistances, and re-runs the solver with −10% relief per loss mechanism to identify the true bottleneck.',
          pl: 'Wyznacza krzywą polaryzacji (48 logarytmicznych obciążeń w [1 Ω; 1 MΩ] + OCV z odrzuceniem no_feasible_solution oraz 26-krokowym złotym podziałem w log₁₀(R) do klasyfikacji peakStatus i R_opt — null przy nierozstrzygniętej granicy), udostępnia odrębne opory R_Ω / R_app / R_diff i powtarza pełne obliczenia przy 10% osłabieniu każdej straty osobno.',
        },
        formulaLines: [
          'Polarization domain: R_ext ∈ [1 Ω, 1 MΩ] + OCV;  peakStatus ∈ {resolved_interior, unresolved_upper_bound, unresolved_lower_bound, no_valid_operating_point}',
          'ΔP_k (%) = 100 · [ P(relief_k = −10%) − P_op ] / P_op',
          'Tested: ohmic (0.9·R_ohmic), cathode kinetic (0.9·η_act,c), anode kinetic (0.9·η_act,a), O₂ transport (j_lim/0.9), bio supply (I_supply/0.9)',
        ],
        assumptionsNote: {
          en: 'Strictly separates directly observed voltage losses from the inferred primary limiting mechanism; evaluated quasi-steadily at the current biofilm state.',
          pl: 'Ściśle oddziela obserwowane spadki napięcia od wnioskowanego wąskiego gardła; ocena jest quasi-ustalona dla bieżącego stanu biofilmu.',
        },
        paramOrigins: [
          {
            symbol: 'P_op, η_k',
            name: { en: 'Baseline operating point & voltage loss ledger', pl: 'Bazowy punkt pracy i bilans strat napięcia' },
            value: { en: 'from Step 5', pl: 'z Kroku 5' },
            unit: 'W, V',
            sourceKind: 'derived_step',
            originDetail: {
              en: 'Every counterfactual re-invokes evaluateCircuit cleanly without heuristic shortcuts.',
              pl: 'Każdy test kontrfaktyczny wywołuje pełny solver evaluateCircuit bez heurystycznych skrótów.',
            },
            targetAnchor: 'step-l1-5',
          },
          {
            symbol: '−10% relief, [1 Ω, 1 MΩ]',
            name: { en: 'Counterfactual perturbation & adaptive polarization sweep grid', pl: 'Perturbacja kontrfaktyczna i adaptacyjna siatka obciążenia' },
            value: { en: '−10% per loss; 48 loads (L1) / 20 loads (L2) on [1 Ω, 1 MΩ]', pl: '−10% na każdą stratę; 48 obciążeń (L1) / 20 (L2) w [1 Ω; 1 MΩ]' },
            unit: '%, Ω',
            sourceKind: 'model_assumption',
            originDetail: {
              en: 'Diagnostic protocol parameters defined in src/simulation/engine.ts (EXTERNAL_LOAD_MIN_OHM..MAX_OHM) and src/simulation/analytics.ts.',
              pl: 'Parametry protokołu diagnostycznego zdefiniowane w src/simulation/engine.ts (EXTERNAL_LOAD_MIN_OHM..MAX_OHM) i src/simulation/analytics.ts.',
            },
            targetAnchor: 'out-internal-resistance-definitions',
          },
        ],
        liveResultKey: 'l1-limiting',
        equationAnchor: 'eq-limiting-diagnosis',
        codeLocator: { file: 'src/simulation/analytics.ts', symbol: 'diagnoseLimitingMechanism / analyzePolarizationCurve' },
      },
    ],
  },

  // =========================================================================
  // LEVEL 3 · L2 — EXPLICIT 1D POROUS-ANODE REACTION-DIFFUSION-CONDUCTION FVM
  // =========================================================================
  {
    fidelity: 'L2',
    tierIndex: 3,
    badge: { en: 'Tier 3 · L2', pl: 'Poziom 3 · L2' },
    tabLabel: { en: 'L2 · 1D porous anode FVM', pl: 'L2 · Porowata anoda 1D' },
    tabSubtitle: {
      en: 'Tier 3 · L1 + 4 coupled 1D PDEs inside anode (N = 40)',
      pl: '3. stopień · L1 + 4 sprzężone PDE 1D w anodzie (N = 40)',
    },
    title: {
      en: 'L2 — Explicit 1D Porous-Anode Reaction–Diffusion–Conduction Model (FVM, N = 40)',
      pl: 'L2 — Przestrzenny model porowatej anody 1D: reakcja–dyfuzja–przewodzenie (FVM, N = 40)',
    },
    subtitle: {
      en: 'The highest deployed physical tier: resolves spatial gradients of substrate S(x), dissolved O₂(x), solid matrix potential φ_s(x), and pore electrolyte potential φ_l(x) across physical anode thickness L_a.',
      pl: 'Najwyższy wdrożony poziom fizyczny: rozwiązuje przestrzenne profile stężenia substratu S(x), rozpuszczonego O₂(x), potencjału matrycy stałej φ_s(x) oraz potencjału elektrolitu w porach φ_l(x) wzdłuż grubości anody L_a.',
    },
    exampleId: 'worked-air-l2',
    exampleNote: {
      en: 'Live numbers below come from Worked Example B (Air-Cathode L2 with 6.4 mm wet uncompressed carbon felt, back-plate collector, 1 active face, N = 40 nodes).',
      pl: 'Żywe liczby poniżej pochodzą z Przykładu B (katoda powietrzna L2 z filcem węglowym 6,4 mm mokrym nieskompresowanym, kolektorem tylnym, 1 aktywną stroną i siatką N = 40).',
    },
    inheritsFrom: 'L1',
    includesPhysics: [
      {
        en: 'All L1 thermodynamics (Nernst evaluated locally per node S_i), cathode two-film GDL transport, parallel cathode ORR Butler–Volmer, bulk ohmic resistance, and 3-pathway COD conservation.',
        pl: 'Cała termodynamika L1 (równanie Nernsta liczone lokalnie w każdym węźle dla S_i), transport O₂ w GDL, kinetyka ORR katody, opór elektrolitu/membrany/styków i 3-ścieżkowy bilans ChZT.',
      },
      {
        en: '4 coupled 1D conservation PDEs across x ∈ [0, L_a] (S, C_O2, φ_s, φ_l) solved with exact 4×4 block-tridiagonal Thomas factorization inside damped Newton–Raphson.',
        pl: '4 sprzężone równania PDE 1D na odcinku x ∈ [0, L_a] (S, C_O2, φ_s, φ_l) rozwiązywane tłumioną metodą Newtona–Raphsona z faktoryzacją blokowo-trójprzekątniową Thomasa 4×4.',
      },
      {
        en: 'Biofilm pore occlusion (ε_l), collector geometries (back plate, Ti spine, edge frame), exact mass-conserving biofilm distribution ∫w(x)dx = 1, and exact 4-term anode overpotential decomposition.',
        pl: 'Zatykanie porów przez biofilm (ε_l), geometrie kolektora prądu (płyta tylna, rdzeń Ti, ramka brzegowa), zachowanie masy biofilmu ∫w(x)dx = 1 oraz dokładny 4-składnikowy rozkład nadpotencjału anody.',
      },
    ],
    approximations: [
      {
        en: '1D thickness coordinate only (ignores 2D/3D edge current spreading and convective flow/advection through pores).',
        pl: 'Wyłącznie jeden wymiar w głąb grubości elektrody 1D (pomija efekty krawędziowe 2D/3D oraz przepływ adwekcyjny cieczy przez pory).',
      },
      {
        en: 'No local pore pH gradient (uniform bulk pH applied across anode depth); solid-mass-conserving uniaxial compression ratios (λ = 0.75, τ × 1.18) and pore O₂ scavenging cap are explicitly illustrative.',
        pl: 'Brak lokalnego gradientu pH w porach (stosowane jest jednorodne pH objętościowe); zachowujący objętość fazy stałej współczynnik ściskania (λ = 0,75; τ × 1,18) i limit zmiatania O₂ w porach mają charakter poglądowy.',
      },
      {
        en: 'Porous felt thickness predictions have not yet been calibrated against independent wet-lab pointwise thickness datasets (#43); L3 (full 2D/3D CFD + multi-guild) is not implemented.',
        pl: 'Przewidywania dla grubości filcu nie zostały jeszcze skalibrowane na niezależnych pomiarach laboratoryjnych (#43); poziom L3 (2D/3D CFD + sieci wielogildiowe) nie jest jeszcze zaimplementowany.',
      },
    ],
    steps: [
      // --- L2 STEP 1: POROUS GEOMETRY & TRANSPORT PROPERTIES ---
      {
        id: 'step-l2-1',
        fidelity: 'L2',
        stepNumber: 1,
        title: {
          en: 'Porous anode geometry (V_liq, d_ac) & effective pore transport properties (ε_l, D_eff, κ_eff, σ_eff)',
          pl: 'Geometria porowatej anody (V_liq, d_ac) i efektywne właściwości porów (ε_l, D_eff, κ_eff, σ_eff)',
        },
        shortLabel: { en: '1. Porous properties', pl: '1. Właściwości porów' },
        whatIsCalculated: {
          en: 'Resolves physical anode thickness L_a [m], displaced liquid working volume V_liq, active-face-to-cathode gap d_ac, biofilm-reduced pore porosity ε_l, effective pore diffusivities D_eff,S / D_eff,O2, pore ionic conductivity κ_eff, and matrix electronic conductivity σ_eff.',
          pl: 'Wyznacza fizyczną grubość anody L_a [m], rzeczywistą objętość roboczą cieczy V_liq, efektywny rozstaw d_ac, wolną porowatość po zajęciu przez biofilm ε_l, efektywne dyfuzyjności D_eff,S / D_eff,O2, przewodność jonową w porach κ_eff oraz przewodność elektronową matrycy σ_eff.',
        },
        formulaLines: [
          'L_eff = λ_eff · L_0  (λ = 0.75 for compressed porous felt/foam; 1.0 for rigid/uncompressed),   ε_eff = 1 − (1 − ε_0) / λ_eff',
          'V_mat = A_a · L_eff · (1 − ε_eff) = const,   V_liq = V_chamber − V_mat   (rejects < 5% liquid; zero fabricated floor)',
          'd_ac = axialLength − L_eff   (in fixed_chamber_depth; rejects overlap or < 0.001 m — zero silent 3 mm floor)',
          'ε_l = max(0.05, ε_eff − V_bio / (A_a · L_eff)),   D_eff = D · (ε_l / τ_a),   κ_eff = σ_elec(T) · (ε_l / τ_a)',
        ],
        assumptionsNote: {
          en: 'All geometry, physical fit, and compression route through canonical resolveReactorGeometry & resolveAnodeCompressionPhysics. Compressing a felt/foam sample conserves solid volume V_mat and total internal fiber area (a_s·L_eff = a_s,0·L_0), while rigid materials stay strictly invariant and dry_nominal ≡ wet_uncompressed.',
          pl: 'Cała geometria, dopasowanie fizyczne i ściskanie przechodzą przez kanoniczne resolveReactorGeometry i resolveAnodeCompressionPhysics. Ściskanie filcu/pianki zachowuje objętość fazy stałej V_mat i łączną powierzchnię włókien (a_s·L_eff = a_s,0·L_0), materiały sztywne pozostają niezmienne, a dry_nominal ≡ wet_uncompressed.',
        },
        paramOrigins: [
          {
            symbol: 'L_a, collector, faces, state',
            name: { en: 'Anode thickness, collector geometry, active faces & compression', pl: 'Grubość anody L_a, kolektor, aktywne strony i ściskanie' },
            value: { en: 'Carbon felt: 6.4 mm (domain 0.5–30 mm), back_plate, 1 face', pl: 'Filc węglowy: 6,4 mm (dziedzina 0,5–30 mm), back_plate, 1 strona' },
            unit: 'm',
            sourceKind: 'user_control',
            originDetail: {
              en: 'Set by the user in the Porous Anode L2 controls (only adjustable when the selected material has a documented thickness domain).',
              pl: 'Ustawiane przez użytkownika w kontrolkach porowatej anody L2 (regulacja aktywna tylko dla materiałów z udokumentowanym zakresem grubości).',
            },
            targetAnchor: 'param-anode-thickness-m',
          },
          {
            symbol: 'ε_a, a_s, σ_eff, D_S,liq',
            name: { en: 'Catalog porous properties & aqueous substrate diffusivity', pl: 'Katalogowe parametry porów i dyfuzyjność substratu w wodzie' },
            value: {
              en: `Carbon felt: ε = ${fmt(PRESET_FELT_EPS, 2).en}, a_s = ${PRESET_FELT_AS} m²/m³, σ_eff = ${PRESET_FELT_SIGMA} S/m; D_acetate(25 °C) = 1.09×10⁻⁹ m²/s`,
              pl: `Filc węglowy: ε = ${fmt(PRESET_FELT_EPS, 2).pl}, a_s = ${PRESET_FELT_AS} m²/m³, σ_eff = ${PRESET_FELT_SIGMA} S/m; D_octan(25 °C) = 1,09×10⁻⁹ m²/s`,
            },
            unit: '1, m²/m³, S/m, m²/s',
            sourceKind: 'literature',
            originDetail: {
              en: 'Read from the canonical anode resolver (built-in catalog or custom anode profile #45; overridable in Research Mode).',
              pl: 'Pobierane z kanonicznego resolvera anody (katalog wbudowany lub własny profil anody #45; nadpisywalne w trybie badawczym).',
            },
            targetAnchor: 'cat-group-anodes',
            citationId: 'ahn2013',
          },
          {
            symbol: 'σ_elec(T)',
            name: { en: 'Temperature-adjusted bulk electrolyte conductivity', pl: 'Przewodność elektrolitu w temperaturze pracy' },
            value: { en: 'inherited from L1 Step 2', pl: 'dziedziczone z L1 Krok 2' },
            unit: 'S/m',
            sourceKind: 'derived_step',
            originDetail: {
              en: 'Shared canonical Arrhenius electrolyte conductivity used to scale pore ionic conductivity κ_eff.',
              pl: 'Współdzielona przewodność elektrolitu (Arrhenius) służąca do wyznaczenia przewodności jonowej porów κ_eff.',
            },
            targetAnchor: 'step-l1-2',
          },
          {
            symbol: 'τ_a defaults, λ = 0.75, 1.18, 1 mm',
            name: { en: 'Fallback tortuosity, solid-conserving compression & min liquid gap', pl: 'Zastępcza krętość τ_a, zachowawcze ściskanie i min. szczelina cieczy' },
            value: { en: 'λ = 0.75 (a_s & σ × 1/0.75, τ × 1.18); min gap = 0.001 m (1.0 mm)', pl: 'λ = 0,75 (a_s i σ × 1/0,75; τ × 1,18); min. szczelina = 0,001 m (1,0 mm)' },
            unit: '1, m',
            sourceKind: 'model_assumption',
            originDetail: {
              en: 'Explicitly flagged as illustrative in porousPropertyProvenance unless overridden with lab measurements; sub-millimetre gaps (< 1.0 mm) are rejected explicitly.',
              pl: 'Jawnie oznaczane jako poglądowe w porousPropertyProvenance, o ile nie zostaną nadpisane pomiarami laboratoryjnymi; szczeliny submilimetrowe (< 1,0 mm) są jawnie odrzucane.',
            },
            targetAnchor: 'eq-l2-fvm',
          },
        ],
        liveResultKey: 'l2-porous-props',
        equationAnchor: 'eq-l2-fvm',
        codeLocator: { file: 'src/simulation/l2PorousAnode.ts', symbol: 'resolveAnodePorousProperties / computePorousElectrodeGeometry' },
      },

      // --- L2 STEP 2: 4 COUPLED 1D FVM PDEs ---
      {
        id: 'step-l2-2',
        fidelity: 'L2',
        stepNumber: 2,
        title: {
          en: '4 coupled 1D finite-volume conservation PDEs across anode depth (N = 40)',
          pl: '4 sprzężone równania zachowania 1D metodą objętości skończonych FVM (N = 40)',
        },
        shortLabel: { en: '2. 1D FVM PDEs', pl: '2. Równania PDE 1D' },
        whatIsCalculated: {
          en: 'Computes the 40-node spatial profiles of pore substrate S(x), dissolved oxygen C_O2(x), solid matrix potential φ_s(x), pore electrolyte potential φ_l(x), and local volumetric Faradaic current a_s·j_F(x) [A/m³].',
          pl: 'Wylicza 40-węzłowe profile przestrzenne w głąb anody: stężenia substratu S(x), rozpuszczonego tlenu C_O2(x), potencjału matrycy stałej φ_s(x), potencjału elektrolitu w porach φ_l(x) oraz lokalnej gęstości prądu faradajowskiego a_s·j_F(x) [A/m³].',
        },
        formulaLines: [
          '(1) Substrate:  −d/dx [ D_eff,S · dS/dx ] + r\'\'\'_COD(S, C_O2, φ_s − φ_l) = 0',
          '(2) Pore O₂:    −d/dx [ D_eff,O2 · dC_O2/dx ] + r\'\'\'_O2,aer(S, C_O2) = 0',
          '(3) Solid φ_s:  −d/dx [ σ_eff · dφ_s/dx ] = −a_s · j_F(S, C_O2, φ_s − φ_l)',
          '(4) Pore φ_l:   −d/dx [ κ_eff · dφ_l/dx ] = +a_s · j_F(S, C_O2, φ_s − φ_l)',
          'BC at x = L_a (anolyte): Robin for S, C_O2; φ_l(L_a) = 0; dφ_s/dx = 0.   Anchor φ_s = 0 at collector (x = 0 or spine floor(N/2)).',
        ],
        assumptionsNote: {
          en: 'Biofilm distribution w(x) is normalized strictly so ∫₀^{L_a} w(x) dx = 1 (identical total biofilm mass as L1). Solved via O(N) 4×4 block-tridiagonal Thomas factorization inside damped Newton–Raphson (inner residual tol 10⁻¹⁰).',
          pl: 'Rozkład biofilmu w(x) jest ściśle znormalizowany tak, aby ∫₀^{L_a} w(x) dx = 1 (identyczna łączna masa biofilmu jak w L1). Układ rozwiązuje algorytm blokowo-trójprzekątniowy Thomasa 4×4 wewnątrz tłumionej metody Newtona–Raphsona (tolerancja 10⁻¹⁰).',
        },
        paramOrigins: [
          {
            symbol: 'D_eff,S, D_eff,O2, κ_eff, σ_eff, a_s',
            name: { en: 'Effective porous transport & conduction coefficients', pl: 'Efektywne współczynniki transportu i przewodzenia w porach' },
            value: { en: 'from L2 Step 1', pl: 'z L2 Krok 1' },
            unit: 'm²/s, S/m, m²/m³',
            sourceKind: 'derived_step',
            originDetail: {
              en: 'Coupled directly from Step 1 porous geometry and biofilm pore occlusion.',
              pl: 'Pobrane bezpośrednio z Kroku 1 (geometria porów i zajęcie objętości przez biofilm).',
            },
            targetAnchor: 'step-l2-1',
          },
          {
            symbol: 'E_an,eq(S_i), BV (n_rds = 1)',
            name: { en: 'Local per-node Nernst potential & asymmetric anode kinetics', pl: 'Lokalny potencjał Nernsta w węźle S_i i kinetyka BV' },
            value: { en: 'shared canonical resolver with L1', pl: 'wspólny kanoniczny resolver z L1' },
            unit: 'V vs SHE, A/m²',
            sourceKind: 'derived_step',
            originDetail: {
              en: 'Calls the exact same anodeEquilibriumPotentialSheV and single-electron BV law as L1 — zero duplicated physics.',
              pl: 'Wywołuje dokładnie te same funkcje anodeEquilibriumPotentialSheV i jednoelektronowego BV co L1 — brak duplikacji równań.',
            },
            targetAnchor: 'step-l1-1',
          },
          {
            symbol: 'r_O2,max,proj, w(x), N = 40',
            name: { en: 'Pore O₂ scavenging cap, biofilm profile & mesh size', pl: 'Limit zmiatania O₂ w porach, profil biofilmu i siatka FVM' },
            value: {
              en: `r_O2,max = ${fmt(L2_POROUS_AEROBIC_O2_SCAVENGING_MAX_MOL_PER_M2_S, 2).en} mol/(m²·s), N = ${DEFAULT_L2_MESH_NODES}`,
              pl: `r_O2,max = ${fmt(L2_POROUS_AEROBIC_O2_SCAVENGING_MAX_MOL_PER_M2_S, 2).pl} mol/(m²·s), N = ${DEFAULT_L2_MESH_NODES}`,
            },
            unit: 'mol/(m²·s), nodes',
            sourceKind: 'model_assumption',
            originDetail: {
              en: 'Illustrative aerobic O₂-scavenging scale distributed via w(x) and uniform 40-cell FVM discretization (edge_frame scales σ_eff by 0.65).',
              pl: 'Poglądowa skala tlenowego zmiatania O₂ rozłożona według w(x) oraz jednorodna siatka 40 objętości skończonych (edge_frame skaluje σ_eff przez 0,65).',
            },
            targetAnchor: 'const-l2-o2-scavenging',
          },
        ],
        liveResultKey: 'l2-fvm-pdes',
        equationAnchor: 'eq-l2-fvm',
        codeLocator: { file: 'src/simulation/l2PorousAnode.ts', symbol: 'solveL2PorousAnodeOperatingPoint' },
      },

      // --- L2 STEP 3: OUTER CIRCUIT COUPLING ---
      {
        id: 'step-l2-3',
        fidelity: 'L2',
        stepNumber: 3,
        title: {
          en: 'Self-consistent coupling of 1D anode with cathode ORR, bulk ohmic resistance & R_ext',
          pl: 'Samouzgodnione sprzężenie anody 1D z katodą ORR, oporem objętościowym i obciążeniem R_ext',
        },
        shortLabel: { en: '3. Circuit coupling', pl: '3. Sprzężenie obwodu' },
        whatIsCalculated: {
          en: 'Finds the terminal anode collector potential φ_col so the integrated anode current I = A_a · ∫₀^{L_a} a_s·j_F(x) dx satisfies the exact whole-cell Kirchhoff balance with cathode ORR and external load R_ext.',
          pl: 'Dobiera potencjał kolektora anody φ_col tak, aby scałkowany prąd anody I = A_a · ∫₀^{L_a} a_s·j_F(x) dx spełniał ścisły bilans napięć Kirchhoffa z katodą ORR i obciążeniem zewnętrznym R_ext.',
        },
        formulaLines: [
          'I(φ_col) = A_a · Σ_{i=1}^{40} a_s · j_F,i · Δx',
          'E_cat,eq − η_act,c(I) − η_conc,c(I) − I·(R_elec + R_mem + R_cat + R_gdl + R_contacts + R_ext) = φ_col',
          'Note: lumped anode ASR from L1 is EXCLUDED here because 1D FVM solves Δφ_s and Δφ_l explicitly.',
        ],
        assumptionsNote: {
          en: 'Avoids double counting anode ohmic resistance between L1 and L2; exposes exact FVM charge residual [A] and mass residual [kg/s] on every snapshot.',
          pl: 'Unika podwójnego liczenia oporu omowego anody między L1 i L2; w każdej migawce udostępnia jawne residua FVM: ładunku [A] i masy [kg/s].',
        },
        paramOrigins: [
          {
            symbol: 'I(φ_col), Δφ_s, Δφ_l',
            name: { en: 'Integrated 1D porous anode current & internal potential drops', pl: 'Scałkowany prąd anody 1D i wewnętrzne spadki potencjału' },
            value: { en: 'from L2 Step 2', pl: 'z L2 Krok 2' },
            unit: 'A, V',
            sourceKind: 'derived_step',
            originDetail: {
              en: 'Returned by the inner 40-node Newton–Thomas FVM solver on each outer secant/bisection iteration.',
              pl: 'Zwracane przez wewnętrzny 40-węzłowy solver Newtona–Thomasa w każdej iteracji zewnętrznej.',
            },
            targetAnchor: 'step-l2-2',
          },
          {
            symbol: 'Cathode ORR & bulk R_ohmic',
            name: { en: 'Cathode kinetics, GDL limit & non-anode ohmic resistance', pl: 'Kinetyka katody, limit GDL i pozaanodowa rezystancja omowa' },
            value: { en: 'inherited from L1 Steps 2–4', pl: 'dziedziczone z L1 Kroków 2–4' },
            unit: 'V, Ω, A/m²',
            sourceKind: 'derived_step',
            originDetail: {
              en: 'Uses the exact same cathode and bulk electrolyte/separator resolvers as L1.',
              pl: 'Korzysta z dokładnie tych samych resolverów katody, elektrolitu i separatora co L1.',
            },
            targetAnchor: 'step-l1-4',
          },
          {
            symbol: 'R_ext',
            name: { en: 'External load resistance', pl: 'Obciążenie zewnętrzne' },
            value: { en: `${AIR_CATHODE_MFC_PRESET.externalResistanceOhm}`, pl: `${AIR_CATHODE_MFC_PRESET.externalResistanceOhm}` },
            unit: 'Ω',
            sourceKind: 'user_control',
            originDetail: {
              en: 'Controlled by the External Load slider or Open Circuit toggle.',
              pl: 'Ustawiane przez użytkownika suwakiem Obciążenie zewnętrzne R_ext lub OCV.',
            },
            targetAnchor: 'param-external-resistance',
          },
        ],
        liveResultKey: 'l2-coupled-op',
        equationAnchor: 'eq-l2-fvm',
        codeLocator: { file: 'src/simulation/l2PorousAnode.ts', symbol: 'solveL2PorousAnodeOperatingPoint' },
      },

      // --- L2 STEP 4: EXACT 4-TERM ANODE OVERPOTENTIAL DECOMPOSITION ---
      {
        id: 'step-l2-4',
        fidelity: 'L2',
        stepNumber: 4,
        title: {
          en: 'Exact 4-term L2 anode overpotential decomposition (Joule-power ledger)',
          pl: 'Dokładny 4-składnikowy rozkład nadpotencjału anody L2 (bilans mocy Joule’a)',
        },
        shortLabel: { en: '4. 4-term anode loss', pl: '4. Rozkład strat anody' },
        whatIsCalculated: {
          en: 'Decomposes total anode overpotential η_an,tot into four exact, non-overlapping current-weighted losses: BV activation η_BV,a, solid matrix ohmic η_ohm,s, pore ionic η_ion,l, and pore substrate concentration η_conc,pore.',
          pl: 'Rozbija całkowity nadpotencjał anody η_an,tot na cztery dokładne, rozłączne składowe ważone prądem: aktywację BV η_BV,a, opór matrycy stałej η_ohm,s, opór jonowy w porach η_ion,l oraz stratę stężeniową substratu w porach η_conc,pore.',
        },
        formulaLines: [
          'η_an,tot = η_BV,a + η_ohm,s + η_ion,l + η_conc,pore   (|sum − η_an,tot| < 10⁻¹² V)',
          'η_ohm,s = (A_a / I) · ∫₀^{L_a} σ_eff · (dφ_s/dx)² dx   (matrix electronic Joule loss)',
          'η_ion,l = (A_a / I) · ∫₀^{L_a} κ_eff · (dφ_l/dx)² dx   (pore electrolyte ionic Joule loss)',
          'η_conc,pore = (A_a / I) · ∫₀^{L_a} a_s·j_F(x) · [E_an,eq(S(x)) − E_an,eq(S_bulk)] dx',
        ],
        assumptionsNote: {
          en: 'Directly reveals why making an anode thicker eventually stops helping or hurts power: matrix ohmic, pore ionic, and pore-depletion penalties grow with L_a.',
          pl: 'Bezpośrednio pokazuje, dlaczego pogrubianie anody w końcu przestaje zwiększać moc (lub ją obniża): wraz z L_a rosną Spadek w matrycy Δφ_s, straty jonowe w porach i wyczerpanie substratu w głębi elektrody.',
        },
        paramOrigins: [
          {
            symbol: 'S(x), φ_s(x), φ_l(x), j_F(x)',
            name: { en: 'Converged 40-node 1D spatial fields', pl: 'Zbieżne 40-węzłowe profile przestrzenne 1D' },
            value: { en: 'from L2 Steps 2–3', pl: 'z L2 Kroków 2–3' },
            unit: 'kg/m³, V, A/m²',
            sourceKind: 'derived_step',
            originDetail: {
              en: 'Integrated directly on the finite-volume faces and cells (no post-hoc approximations).',
              pl: 'Całkowane bezpośrednio na ściankach i komórkach siatki objętości skończonych (bez przybliżeń a posteriori).',
            },
            targetAnchor: 'out-l2-anode-overpotential-decomp',
          },
        ],
        liveResultKey: 'l2-anode-decomp',
        equationAnchor: 'eq-l2-fvm',
        codeLocator: { file: 'src/simulation/l2PorousAnode.ts', symbol: 'solveL2PorousAnodeOperatingPoint (4-term decomposition)' },
      },

      // --- L2 STEP 5: BAND 2 TIME INTEGRATION IN L2 ---
      {
        id: 'step-l2-5',
        fidelity: 'L2',
        stepNumber: 5,
        title: {
          en: 'Time-dependent L2 integration (Band 2, conservative 8-substep RK2)',
          pl: 'Całkowanie czasowe L2 w Paśmie 2 (konserwatywna metoda RK2, 8 podkroków)',
        },
        shortLabel: { en: '5. L2 time (RK2)', pl: '5. Czas L2 (RK2)' },
        whatIsCalculated: {
          en: 'Advances bulk COD S(t) and the 4 biofilm states using the same 3-pathway COD conservation equations as L1, re-solving the full 40-node 1D FVM anode at each midpoint substep.',
          pl: 'Całkuje w czasie objętościowe ChZT S(t) oraz 4 stany biofilmu z tym samym 3-ścieżkowym bilansem ChZT co w L1, rozwiązując pełne 40-węzłowe FVM 1D w każdym podkroku punktu środkowego.',
        },
        formulaLines: [
          '8-substep 2nd-order Runge–Kutta (RK2 / midpoint), max substep h ≤ 1800 s, CFL dilution guard Q·h/V ≤ 0.25',
          'At each substep: update biofilm pore occupancy ε_l(t) → solve 1D FVM → accumulate 3-pathway COD & biomass rates',
        ],
        assumptionsNote: {
          en: 'As biofilm grows in Band 2, pore volume fraction ε_l decreases dynamically inside L2, coupling biofilm aging directly back into internal pore diffusion and ionic conduction.',
          pl: 'W miarę narastania biofilmu w Paśmie 2 efektywna porowatość ε_l maleje dynamicznie, sprzęgając starzenie biofilmu z oporami dyfuzji i przewodnictwa jonowego w porach.',
        },
        paramOrigins: [
          {
            symbol: '3-pathway COD & biofilm rates',
            name: { en: 'Conservation ODEs shared with L1', pl: 'Równania bilansu masy wspólne z L1' },
            value: { en: 'shared with L1 Step 6', pl: 'wspólne z L1 Krok 6' },
            unit: 'kg/s, kg/m²',
            sourceKind: 'derived_step',
            originDetail: {
              en: 'Uses the exact same closed COD & electron stoichiometry as L1 Step 6.',
              pl: 'Stosuje dokładnie ten sam zamknięty bilans elektronów i ChZT co w L1 Krok 6.',
            },
            targetAnchor: 'step-l1-6',
          },
          {
            symbol: 'RK2, 8 substeps, h ≤ 1800 s',
            name: { en: 'Numerical time-stepping parameters for L2', pl: 'Parametry numeryczne całkowania czasowego L2' },
            value: { en: '8 substeps, max 30 min, CFL ≤ 0.25', pl: '8 podkroków, maks. 30 min, CFL ≤ 0,25' },
            unit: 's, 1',
            sourceKind: 'model_assumption',
            originDetail: {
              en: 'Balanced for interactive browser throughput while preserving strict COD mass conservation.',
              pl: 'Dobrane dla responsywności obliczeń w przeglądarce przy ścisłym zachowaniu bilansu masy ChZT.',
            },
            targetAnchor: 'eq-biofilm-ode',
          },
        ],
        liveResultKey: 'l2-time',
        equationAnchor: 'eq-biofilm-ode',
        codeLocator: { file: 'src/simulation/engine.ts', symbol: 'stepSimulation (L2 RK2 branch)' },
      },
    ],
  },
] as const;

export function filterMethodologyGuides(
  fidelityFilter: 'all' | 'L0' | 'L1' | 'L2',
  searchQuery: string
): readonly MethodologyLevelGuide[] {
  const q = searchQuery.trim().toLowerCase();
  const byLevel =
    fidelityFilter === 'all'
      ? METHODOLOGY_LEVEL_GUIDES
      : METHODOLOGY_LEVEL_GUIDES.filter((g) => g.fidelity === fidelityFilter);

  if (!q) return byLevel;

  const out: MethodologyLevelGuide[] = [];
  for (const guide of byLevel) {
    const levelText = [
      guide.fidelity,
      guide.badge.en,
      guide.badge.pl,
      guide.title.en,
      guide.title.pl,
      guide.subtitle.en,
      guide.subtitle.pl,
      ...guide.includesPhysics.flatMap((b) => [b.en, b.pl]),
      ...guide.approximations.flatMap((b) => [b.en, b.pl]),
    ]
      .join(' ')
      .toLowerCase();

    const matchingSteps = guide.steps.filter((st) => {
      const hay = [
        st.id,
        st.title.en,
        st.title.pl,
        st.whatIsCalculated.en,
        st.whatIsCalculated.pl,
        ...st.formulaLines,
        st.assumptionsNote.en,
        st.assumptionsNote.pl,
        st.codeLocator.file,
        st.codeLocator.symbol,
        ...st.paramOrigins.flatMap((p) => [
          p.symbol,
          p.name.en,
          p.name.pl,
          p.value.en,
          p.value.pl,
          p.originDetail.en,
          p.originDetail.pl,
          p.citationId ?? '',
        ]),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });

    if (matchingSteps.length > 0) {
      out.push({ ...guide, steps: matchingSteps });
    } else if (levelText.includes(q)) {
      out.push(guide);
    }
  }
  return out;
}
