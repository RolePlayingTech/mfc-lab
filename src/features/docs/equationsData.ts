import type { DocEquationSpec } from './docTypes.ts';

/**
 * Complete governing equations & numerical methods implemented in MFC Lab
 * across L0, L1, L2, diagnostics, uncertainty (LHS), and bounded calibration.
 * Every equation traces directly to its authoritative source file and symbol.
 */
export const DOC_EQUATIONS: readonly DocEquationSpec[] = [
  {
    id: 'eq-l0-circuit',
    code: 'Eq. 1',
    sectionId: 'sec-equations-numerical',
    title: {
      en: 'L0 Analytic Benchmark Circuit (Zero Biology / Zero Material Coupling)',
      pl: 'Analityczny obwód wzorcowy L0 (bez biologii i bez sprzężenia materiałowego)',
    },
    topologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
    fidelities: ['L0'],
    formulaLines: [
      'I = E_oc / (R_int + R_ext)   (for finite R_ext > 0;  I = 0 at OCV)',
      'V_term = I · R_ext   (V_term = E_oc at OCV)',
      'P = V_term · I = I² · R_ext,   P_max = E_oc² / (4 · R_int)  at R_ext = R_int',
      'j_a = I / A_a,   j_c = I / A_c,   p_a = P / A_a,   p_c = P / A_c,   p_V = P / V_liq',
    ],
    symbolDefinitions: [
      { symbol: 'E_oc', unit: 'V', meaning: { en: 'Manual reversible open-circuit baseline voltage', pl: 'Ręczne bazowe napięcie obwodu otwartego' } },
      { symbol: 'R_int', unit: 'Ω', meaning: { en: 'Manual lumped internal resistance', pl: 'Ręczna skupiona rezystancja wewnętrzna' } },
      { symbol: 'R_ext', unit: 'Ω', meaning: { en: 'External load resistance (∞ = OCV)', pl: 'Rezystancja obciążenia zewnętrznego (∞ = OCV)' } },
      { symbol: 'A_a, A_c', unit: 'm²', meaning: { en: 'Projected anode and cathode areas', pl: 'Powierzchnie rzutowane anody i katody' } },
      { symbol: 'V_liq', unit: 'm³', meaning: { en: 'Effective liquid working volume', pl: 'Efektywna objętość robocza cieczy' } },
    ],
    derivationAndRationale: {
      en: 'Linear Thévenin equivalent voltage source used exclusively as an analytic verification benchmark. Intentionally ignores biology, substrates, catalysts, GDL, temperature, pH, separators, and physical anode thickness.',
      pl: 'Liniowe źródło zastępcze Thévenina służące wyłącznie jako analityczny wzorzec weryfikacyjny. Celowo pomija biologię, substraty, katalizatory, GDL, temperaturę, pH, separatory i grubość anody.',
    },
    signConvention: {
      en: 'I ≥ 0 discharges from cathode to anode through external load R_ext; V_term = E_oc − I·R_int ≥ 0.',
      pl: 'I ≥ 0 płynie od katody do anody przez obciążenie zewnętrzne R_ext; V_term = E_oc − I·R_int ≥ 0.',
    },
    numericalMethod: {
      en: 'Closed-form analytic evaluation in IEEE-754 double precision; voltage balance residual |E_oc − (V_term + I·R_int)| ~ 10⁻¹⁶ V.',
      pl: 'Zamknięty wzór analityczny w podwójnej precyzji IEEE-754; residuum bilansu napięć |E_oc − (V_term + I·R_int)| ~ 10⁻¹⁶ V.',
    },
    boundaryAndInitialConditions: {
      en: 'Quasi-steady algebraic map; dynamic Band 2 stepping in L0 updates only cumulative charge ∫I dt and energy ∫P dt with frozen COD/biofilm.',
      pl: 'Quasi-ustalone odwzorowanie algebraiczne; krok czasowy Pasma 2 w L0 całkuje jedynie ładunek ∫I dt i energię ∫P dt przy zamrożonym ChZT i biofilmie.',
    },
    limitations: {
      en: 'Never predicts kinetic activation curvature, O₂ mass-transport ceilings, COD depletion, or material differences.',
      pl: 'Nie przewiduje nieliniowości aktywacji, ograniczeń transportu O₂, wyczerpywania ChZT ani wpływu materiałów.',
    },
    provenance: 'calculated',
    verification: 'source_verified',
    sourceLocator: { file: 'src/simulation/engine.ts', symbol: 'evaluateCircuit (L0 branch)' },
    citationIds: ['logan2006'],
  },
  {
    id: 'eq-nernst',
    code: 'Eq. 2',
    sectionId: 'sec-equations-numerical',
    title: {
      en: 'Half-Cell Nernst Equilibrium Potentials, Single-Chamber pH Coupling & Ag/AgCl Scale',
      pl: 'Potencjały równowagowe Nernsta półogniw, sprzężenie pH i skala Ag/AgCl',
    },
    topologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
    fidelities: ['L1', 'L2'],
    formulaLines: [
      'E_an,eq(T, pH_a, S) = E°_an(T) − (m/n)·(ln(10)·R·T/F)·pH_a − (R·T/(n·F))·[ln(Q_ref) + ln(max(S, S_floor)/S_ref)] + (R·T/(n·F))·[ν_DIC·ln(α_1(pH_a, T)/α_1,ref) − ln(α_sub(pH_a)/α_sub,ref)]',
      'α_1(pH, T) = 1 / (1 + 10^(pK_a1(T) − pH) + 10^(pH − pK_a2(T))),    α_sub(pH) = 1 / (1 + 10^(pK_a,sub − pH))',
      'E°_an(T) = E°_an(298.15 K) + (dE°_an/dT)·(T − 298.15)',
      'E_cat,eq(T, pH_c, p_O2) = [1.229 − 8.46×10⁻⁴·(T − 298.15)] − (ln(10)·R·T/F)·pH_c + (R·T/(4F))·ln(max(p_O2 / P_atm, 10⁻⁶))',
      'E_rev = max(0, E_cat,eq − E_an,eq)',
      'E_Ag/AgCl(T) = 0.197 − 6.6×10⁻⁴·(T − 298.15)   [V vs SHE];   E_vs_Ag/AgCl = E_vs_SHE − E_Ag/AgCl(T)',
    ],
    symbolDefinitions: [
      { symbol: 'm/n', unit: '1', meaning: { en: 'Reference bicarbonate H⁺/e⁻ stoichiometry: 9/8 (acetate/wastewater), 14/12 (complete 12e⁻ lactate), 5/4 (incomplete 4e⁻ lactate → acetate), 30/24 (direct glucose)', pl: 'Referencyjna stechiometria wodorowęglanowa H⁺/e⁻: 9/8 (octan/ścieki), 14/12 (pełny 12e⁻ mleczan), 5/4 (niepełny 4e⁻ mleczan → octan), 30/24 (bezpośrednia glukoza)' } },
      { symbol: 'ν_DIC, α_1, α_sub, α_prod', unit: '1', meaning: { en: 'Moles DIC per mole substrate (2/3/1/6), bicarbonate fraction α_1(pH, T) from Harned pK_a1(T) ≈ 6.351 & pK_a2(T) ≈ 10.330, donor fraction α_sub (pK_a 4.756 acetate, 3.86 lactate, 1 neutral glucose), and product-acetate fraction α_prod (pK_a 4.756) for 4e⁻ lactate → acetate', pl: 'Liczba moli DIC na mol substratu (2/3/1/6), ułamek wodorowęglanowy α_1(pH, T) z równań Harneda pK_a1(T) ≈ 6,351 i pK_a2(T) ≈ 10,330, ułamek donora α_sub (pK_a 4,756 octan, 3,86 mleczan, 1 glukoza) oraz octanu produktu α_prod (pK_a 4,756) dla 4e⁻ mleczan → octan' } },
      { symbol: 'S_floor, S_ref', unit: 'kg/m³', meaning: { en: 'Positivity floor 10⁻⁶ kg/m³ and reference 1.0 kg COD/m³', pl: 'Dolna granica numeryczna 10⁻⁶ kg/m³ i odniesienie 1,0 kg ChZT/m³' } },
      { symbol: 'p_O2', unit: 'Pa', meaning: { en: 'Humidified air-side O₂ partial pressure y_O2·(P_atm − RH·P_sat(T))', pl: 'Ciśnienie cząstkowe O₂ po nawilżeniu y_O2·(P_atm − RH·P_sat(T))' } },
      { symbol: 'pH_a, pH_c', unit: '1', meaning: { en: 'Anolyte & catholyte pH (air-cathode enforces pH_c = pH_a)', pl: 'pH anolitu i katolitu (katoda powietrzna wymusza pH_c = pH_a)' } },
    ],
    derivationAndRationale: {
      en: 'Single canonical thermodynamic resolver shared identically by L1 and L2 (anodeEquilibriumPotentialSheV). Fermentable glucose defaults to the acetate couple unless the microbe record sets directGlucoseOxidation = true (currently Rhodoferax ferrireducens T118). Anaerobic incomplete lactate oxidizers (Shewanella oneidensis MR-1, S. putrefaciens, Shewanella sp. MR-4, Desulfovibrio vulgaris; incompleteLactateToAcetate = true) automatically route lactate through the 4e⁻ lactate → acetate + HCO₃⁻ couple (E° = +0.0902 V, E_ref = −0.4615 V at 5 mM HCO₃⁻, equimolar [Ac]/[Lac]) coupled to a mass-conserving 2-pool lactate/acetate COD balance (1/3 EET + growth, 2/3 soluble acetate accumulation). Continuous aqueous carbonate equilibrium [HCO₃⁻] = α_1(pH, T)·C_T and weak-acid speciation preserve Logan (2006) reference potentials identically at pH 7.0, 25 °C.',
      pl: 'Jeden kanoniczny resolver termodynamiczny współdzielony identycznie przez L1 i L2 (anodeEquilibriumPotentialSheV). Fermentowalna glukoza używa pary octanowej, chyba że organizm ma directGlucoseOxidation = true (obecnie Rhodoferax ferrireducens T118). Beztlenowe organizmy niepełnie utleniające mleczan (Shewanella oneidensis MR-1, S. putrefaciens, Shewanella sp. MR-4, Desulfovibrio vulgaris; incompleteLactateToAcetate = true) automatycznie prowadzą mleczan przez parę 4e⁻ mleczan → octan + HCO₃⁻ (E° = +0,0902 V, E_ref = −0,4615 V przy 5 mM HCO₃⁻ i równomolowym [Ac]/[Lac]) sprzężoną z zachowującym masę 2-pulowym bilansem ChZT mleczan/octan (1/3 EET + wzrost, 2/3 akumulacja rozpuszczonego octanu). Ciągła równowaga węglanowa i dysocjacja kwasów zachowują dokładnie wzorzec Logana (2006) w pH 7,0, 25 °C.',
    },
    signConvention: {
      en: 'Potentials are reduction potentials [V vs SHE]. E_cat,eq > E_an,eq produces positive reversible cell EMF E_rev.',
      pl: 'Potencjały są potencjałami redukcyjnymi [V vs SHE]. E_cat,eq > E_an,eq daje dodatnią odwracalną SEM ogniwa E_rev.',
    },
    numericalMethod: {
      en: 'Direct analytic evaluation with Buck/Tetens saturation vapor pressure P_sat(T) = 611.21·exp[(18.678 − T_C/234.5)·(T_C/(257.14 + T_C))] Pa, Harned–Davis pK_a1(T) & Harned–Scholes pK_a2(T) carbonate fractions, and substrate floor S_floor = 10⁻⁶ kg/m³.',
      pl: 'Bezpośrednie obliczenie analityczne z równaniem Bucka/Tetensa dla prężności pary P_sat(T) = 611,21·exp[(18,678 − T_C/234,5)·(T_C/(257,14 + T_C))] Pa, ułamkami węglanowymi Harneda–Davisa pK_a1(T) i Harneda–Scholesa pK_a2(T) oraz dolną granicą S_floor = 10⁻⁶ kg/m³.',
    },
    boundaryAndInitialConditions: {
      en: 'Applies at every quasi-steady L1 evaluation and locally per FVM node S_i in L2. At S = 0, S_floor prevents ln(0) = −∞ and emits warning substrate_depleted_nernst_floor.',
      pl: 'Stosowane w każdym punkcie quasi-ustalonym L1 oraz lokalnie w węzłach FVM S_i w L2. Dla S = 0 wartość S_floor zapobiega ln(0) = −∞ i emituje ostrzeżenie substrate_depleted_nernst_floor.',
    },
    limitations: {
      en: 'Zero-ionic-strength activity approximation (Debye–Hückel activity coefficients and CO₂(g) headspace degassing unmodeled); cathode always uses 4e⁻ ORR thermodynamics even for 2e⁻ plain-carbon catalysts (#27).',
      pl: 'Przybliżenie zerowej siły jonowej (bez współczynników aktywności Debye’a–Hückla i odgazowania CO₂(g)); katoda zawsze używa termodynamiki 4e⁻ ORR nawet dla 2e⁻ czystego węgla (#27).',
    },
    provenance: 'literature_range',
    verification: 'source_verified',
    sourceLocator: { file: 'src/simulation/constants.ts', symbol: 'SUBSTRATE_THERMODYNAMICS / INCOMPLETE_LACTATE_TO_ACETATE_THERMODYNAMICS / anodeEquilibriumPotentialSheV' },
    citationIds: ['logan2006', 'thauer1977', 'lanthier2008', 'watson_logan2010', 'pinchuk2011', 'harned_davis1943', 'harned_scholes1941', 'harned_ehlers1933', 'bard_faulkner2001', 'chaudhuri2003'],
    relatedDefectIssues: [27],
  },
  {
    id: 'eq-conductivity-arrhenius',
    code: 'Eq. 3',
    sectionId: 'sec-equations-numerical',
    title: {
      en: 'Electrolyte Ionic Conductivity & Arrhenius Thermal Scaling',
      pl: 'Przewodność jonowa elektrolitu i skalowanie temperaturowe Arrheniusa',
    },
    topologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
    fidelities: ['L1', 'L2'],
    formulaLines: [
      'f_Arr(T, E_a) = exp[ −(E_a / R)·(1/T − 1/298.15) ]',
      'σ_eff(T) = σ_in · f_Arr(T, 15000 J/mol)   if conductivityBasis = "reference_25C"',
      'σ_eff(T) = σ_in                           if conductivityBasis = "measured_at_operating_T"',
      'R_mem(T) = R_mem(25 °C) / f_Arr(T, 13000 J/mol)',
    ],
    symbolDefinitions: [
      { symbol: 'σ_in', unit: 'S/m', meaning: { en: 'User-entered electrolyte conductivity', pl: 'Zadana przewodność jonowa elektrolitu' } },
      { symbol: 'E_a,σ', unit: 'J/mol', meaning: { en: 'Electrolyte ionic mobility Ea = 15000 J/mol (+2.03 %/K at 25 °C)', pl: 'Energia aktywacji mobilności jonów Ea = 15000 J/mol (+2,03 %/K w 25 °C)' } },
      { symbol: 'E_a,mem', unit: 'J/mol', meaning: { en: 'Hydrated membrane ionic Ea = 13000 J/mol', pl: 'Energia aktywacji przewodności jonowej membrany Ea = 13000 J/mol' } },
    ],
    derivationAndRationale: {
      en: 'Captures Walden/viscosity-driven increase in aqueous ionic conductivity with temperature without double-counting when conductivity is already measured at the operating temperature.',
      pl: 'Odzwierciedla wzrost przewodności jonowej z temperaturą (reguła Waldena/lepkość), bez podwójnego skalowania, gdy przewodność zmierzono w temperaturze roboczej.',
    },
    signConvention: {
      en: 'Higher T raises σ_eff and lowers electrolyte and membrane ohmic resistances.',
      pl: 'Wyższa temperatura T zwiększa σ_eff i obniża opory omowe elektrolitu oraz membrany.',
    },
    numericalMethod: {
      en: 'Closed-form exponential evaluation via Kinetics.arrheniusFactor.',
      pl: 'Bezpośrednie obliczenie wykładnicze przez Kinetics.arrheniusFactor.',
    },
    boundaryAndInitialConditions: {
      en: 'Valid for dilute aqueous PBS / wastewater buffers within 278.15–333.15 K.',
      pl: 'Ważne dla rozcieńczonych wodnych buforów PBS i ścieków w zakresie 278,15–333,15 K.',
    },
    limitations: {
      en: 'Ignores ion-specific buffer speciation changes and salting-out effects on dissolved O₂.',
      pl: 'Pomija zmiany specjacji buforów oraz wpływ siły jonowej na rozpuszczalność O₂.',
    },
    provenance: 'literature_range',
    verification: 'source_verified',
    sourceLocator: { file: 'src/simulation/engine.ts', symbol: 'computeEffectiveElectrolyteConductivitySPerM' },
    citationIds: ['codata2018'],
  },
  {
    id: 'eq-separator',
    code: 'Eq. 4',
    sectionId: 'sec-equations-numerical',
    title: {
      en: 'Single-Resolver Membrane / Separator Thickness Law (ASR & O₂ Permeability)',
      pl: 'Jednolity resolver prawa grubości membrany / separatora (ASR i przepuszczalność O₂)',
    },
    topologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
    fidelities: ['L1', 'L2'],
    formulaLines: [
      'ASR(L) = ASR_ref · [ φ + (1 − φ) · (L / L_ref) ]',
      'k_O2(L) = k_O2,ref · (L_ref / L)    (Fickian inverse-thickness law, L > 0)',
      'Membraneless (L = 0):  ASR = 0,   k_O2 = k_O2,ref   (spacing-limited aqueous crossover)',
    ],
    symbolDefinitions: [
      { symbol: 'L, L_ref', unit: 'm', meaning: { en: 'Effective & catalog reference separator thickness', pl: 'Efektywna i katalogowa grubość referencyjna separatora' } },
      { symbol: 'ASR_ref', unit: 'Ω·m²', meaning: { en: 'Reference area-specific ionic resistance at L_ref, 25 °C', pl: 'Referencyjna powierzchniowa rezystancja jonowa dla L_ref, 25 °C' } },
      { symbol: 'φ', unit: '1', meaning: { en: 'Interfacial/boundary-layer fixed share (Nafion 0.96, Terracotta 0.0)', pl: 'Stały udział międzyfazowy (Nafion 0,96; terakota 0,0)' } },
      { symbol: 'k_O2', unit: 'm/s', meaning: { en: 'Dissolved-O₂ mass-transfer coefficient across separator', pl: 'Współczynnik przenikania rozpuszczonego O₂ przez separator' } },
    ],
    derivationAndRationale: {
      en: 'Enforces a single physical law across L1, L2, sweeps, uncertainty sampling, calibration, and 3D visuals. Only separators with an evidence-backed adjustable domain (nafion-117: 51–183 µm [N112–N117]; ceramic-terracotta: 3.0–8.5 mm) accept custom membraneThicknessM; fixed/absent separators (ultrex-cmi7000, membraneless) stay locked to their reference thickness.',
      pl: 'Wymusza jedno prawo fizyczne w L1, L2, sweepach, niepewności, kalibracji i wizualizacji 3D. Tylko separatory z udokumentowanym zakresem regulacji (nafion-117: 51–183 µm [N112–N117]; ceramic-terracotta: 3,0–8,5 mm) akceptują membraneThicknessM; pozostałe (ultrex-cmi7000, membraneless) pozostają zablokowane na grubości referencyjnej.',
    },
    signConvention: {
      en: 'Thinner adjustable separator lowers bulk ASR share (1 − φ) linearly while increasing O₂ crossover inversely (~1/L).',
      pl: 'Cieńszy regulowany separator liniowo obniża część objętościową ASR (1 − φ), ale odwrotnie proporcjonalnie zwiększa dyfuzję O₂ (~1/L).',
    },
    numericalMethod: {
      en: 'Pure deterministic resolver resolveMembraneSeparator; rejects out-of-range thickness via validateConfig.',
      pl: 'Czysta deterministyczna funkcja resolveMembraneSeparator; odrzuca grubości spoza dziedziny w validateConfig.',
    },
    boundaryAndInitialConditions: {
      en: 'Applies strictly within catalog adjustableRangeM on the stated hydration basis (dry nominal for Nafion; fired wall for terracotta).',
      pl: 'Obowiązuje wyłącznie w katalogowym zakresie adjustableRangeM na zadeklarowanej bazie (sucha nominalna dla Nafionu; wypalona ścianka dla terakoty).',
    },
    limitations: {
      en: 'Does NOT model neutral-pH cation competition (Na⁺/K⁺ vs H⁺) or transmembrane pH-splitting power drop (#26). CMI-7000 k_O2 in materials.ts is now 0.94×10⁻⁶ m/s (measured, matching Kim et al. 2007 Table 1; #56 resolved).',
      pl: 'Nie modeluje konkurencji kationów (Na⁺/K⁺ vs H⁺) ani spadku mocy przez rozszczepienie pH na membranie (#26). Wartość k_O2 dla CMI-7000 w materials.ts wynosi obecnie 0,94×10⁻⁶ m/s (zmierzone, zgodne z Tabelą 1 Kim i in. 2007; #56 naprawione).',
    },
    provenance: 'assumed_illustrative',
    verification: 'source_verified',
    sourceLocator: { file: 'src/simulation/engine.ts', symbol: 'resolveMembraneSeparator' },
    citationIds: ['kim2007', 'volkov2021', 'behera2010', 'behera2011', 'liu2004', 'vendor_datasheets'],
    relatedDefectIssues: [26, 56],
  },
  {
    id: 'eq-ohmic-breakdown',
    code: 'Eq. 5',
    sectionId: 'sec-equations-numerical',
    title: {
      en: 'Derived Physical Ohmic Resistance Breakdown (L1 & L2)',
      pl: 'Fizyczny podział rezystancji omowej (L1 i L2)',
    },
    topologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
    fidelities: ['L1', 'L2'],
    formulaLines: [
      'A_eff = √(A_a · A_c)   (electrolyte cross-section);   A_mem = A_c (Air-Cathode) or 0.65·min(A_a, A_c) (H-Cell bridge)',
      'R_elec = (f_bridge · d_ac) / (σ_eff(T) · A_eff),   where f_bridge = 2.2 (H-Cell) or 1.05 (Air-Cathode)',
      'R_mem = ASR(L_mem) / (f_Arr(T, 13000) · A_mem)   (0 when membraneless)',
      'R_electrodes = (ASR_anode·f_treat,R + ASR_ext,col)/A_a + (ASR_cathode + ASR_gdl)/A_c   (L2 replaces ASR_anode with 1D FVM)',
      'R_contacts = 12 Ω (H-Cell)  or  8 Ω (Air-Cathode)   (overridable via cathode.contactResistanceOhm)',
      'R_ohmic = R_elec + R_mem + R_electrodes + R_contacts   (or R_int if deriveInternalResistance = false)',
    ],
    symbolDefinitions: [
      { symbol: 'd_ac', unit: 'm', meaning: { en: 'Effective active-surface-to-cathode gap (respects gapConvention)', pl: 'Efektywny rozstaw od aktywnej powierzchni anody do katody (zależny od gapConvention)' } },
      { symbol: 'f_treat,R', unit: '1', meaning: { en: 'Anode surface treatment resistance multiplier', pl: 'Mnożnik rezystancji obróbki powierzchniowej anody' } },
      { symbol: 'f_bridge', unit: '1', meaning: { en: 'Bridge/geometry constriction factor: 2.2 (H-Cell) or 1.05 (Air-Cathode)', pl: 'Współczynnik przewężenia geometrycznego: 2,2 (H-Cell) lub 1,05 (katoda powietrzna)' } },
      { symbol: 'R_contacts', unit: 'Ω', meaning: { en: 'Default illustrative wiring/clip contact resistance (12 Ω H-Cell / 8 Ω Air-Cathode)', pl: 'Domyślna poglądowa rezystancja styków i przewodów (12 Ω H-Cell / 8 Ω katoda powietrzna)' } },
    ],
    derivationAndRationale: {
      en: 'Separates bulk electrolyte ionic resistance, separator resistance, electrode sheet/matrix ASR, and external wiring contacts. In L2 mode, anode bulk matrix/pore ohmic drops are solved explicitly in the 1D PDE, so computeOhmicBreakdown / evaluateCircuit avoids double-counting anode ASR.',
      pl: 'Rozdziela rezystancję jonową elektrolitu, opór separatora, powierzchniowy opór elektrod oraz styki zewnętrzne. W trybie L2 spadki omowe w matrycy i porach anody są rozwiązywane bezpośrednio w PDE 1D, więc unika się ich podwójnego liczenia.',
    },
    signConvention: {
      en: 'All resistance terms are non-negative [Ω]; ohmic voltage drop is η_ohm = I · R_ohmic ≥ 0.',
      pl: 'Wszystkie składowe rezystancji są nieujemne [Ω]; spadek omowy wynosi η_ohm = I · R_ohmic ≥ 0.',
    },
    numericalMethod: {
      en: 'Direct algebraic evaluation in computeOhmicBreakdown.',
      pl: 'Bezpośrednie obliczenie algebraiczne w computeOhmicBreakdown.',
    },
    boundaryAndInitialConditions: {
      en: 'When gapConvention = "fixed_chamber_depth", d_ac = max(0.003 m, axialLength − L_a) (minimum 3 mm liquid gap; l2PorousAnode.ts).',
      pl: 'Gdy gapConvention = "fixed_chamber_depth", d_ac = max(0,003 m, długość_osiowa − L_a) (minimalna szczelina 3 mm; l2PorousAnode.ts).',
    },
    limitations: {
      en: '1D uniform current-line geometry approximation; ignores 3D edge current spreading and contact degradation over time.',
      pl: 'Jednowymiarowe przybliżenie jednorodnych linii prądu; pomija efekty krawędziowe 3D i degradację styków w czasie.',
    },
    provenance: 'calculated',
    verification: 'source_verified',
    sourceLocator: { file: 'src/simulation/engine.ts', symbol: 'computeOhmicBreakdown' },
    citationIds: ['logan2006'],
  },
  {
    id: 'eq-gdl-transport',
    code: 'Eq. 6',
    sectionId: 'sec-equations-numerical',
    title: {
      en: 'Two-Film Gas/Liquid Cathode O₂ Mass-Transfer & Limiting Current j_lim,O2',
      pl: 'Dwustrefowy transport masy O₂ w katodzie (GDL + ciecz) i prąd graniczny j_lim,O2',
    },
    topologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
    fidelities: ['L1', 'L2'],
    formulaLines: [
      'Air-breathing cathode (two-film gas GDL + wetted catalyst/flooded-pore liquid film):',
      '  D_O2,air(T) = 2.05×10⁻⁵ · (T / 298.15)^1.75  [m²/s]',
      '  D_eff,gdl = D_O2,air(T) · (ε_gdl / τ_gdl) · (1 − s_w)^2.5',
      '  k_gas = D_eff,gdl / L_gdl,   R_gas = L_gdl / D_eff,gdl   [s/m]',
      '  H_cp(T) = 1.246×10⁻⁵ · exp[1500 · (1/T − 1/298.15)]  [mol/(m³·Pa)],   H_cc(T) = H_cp(T) · R · T',
      '  R_gas,liq-eq = H_cc / k_gas = H_cc · R_gas',
      '  R_liq = δ_cl / (0.3 · D_O2,w(T)) + (0.35 · s_w² · L_gdl) / (D_O2,w(T) · ε_gdl / τ_gdl)',
      '  k_O2,ORR = 1 / (H_cc · R_gas + R_liq),   C_O2,sat = H_cc · C_O2,gas = H_cp(T) · p_O2',
      '  j_lim,O2 = 4 · F · k_O2,ORR · C_O2,sat   [A/m² cathode]',
      'Submerged aqueous H-Cell cathode:  j_lim,O2 = 4 · F · (D_O2,w(T) / δ_aq) · C_O2,sat',
    ],
    symbolDefinitions: [
      { symbol: 'ε_gdl, τ_gdl, s_w', unit: '1', meaning: { en: 'GDL porosity, tortuosity, and liquid-flooded pore saturation', pl: 'Porowatość GDL, krętość i nasycenie porów cieczą' } },
      { symbol: 'L_gdl, δ_cl', unit: 'm', meaning: { en: 'GDL thickness and wetted catalyst-layer film thickness', pl: 'Grubość GDL i grubość zwilżonej warstwy katalizatora' } },
      { symbol: 'H_cp(T), H_cc(T)', unit: 'mol/(m³·Pa), 1', meaning: { en: 'Henry solubility 1.246×10⁻⁵·exp[1500·(1/T − 1/298.15)] and dimensionless Ostwald partition H_cc = H_cp·R·T (GasLiquidTransport.henryDimensionlessO2)', pl: 'Stała Henry’ego 1,246×10⁻⁵·exp[1500·(1/T − 1/298,15)] i bezwymiarowy podział Ostwalda H_cc = H_cp·R·T (GasLiquidTransport.henryDimensionlessO2)' } },
    ],
    derivationAndRationale: {
      en: 'Replaces arbitrary scalar limiting-current constants with coupled humidified air-side O₂ partial pressure, saturation-weighted porous gas diffusion (ε/τ)(1−s_w)^2.5, dimensionless Henry liquid-equivalent gas resistance H_cc·R_gas, and wetted catalyst + flooded-pore liquid film resistance.',
      pl: 'Zastępuje arbitralne skalarne limity prądowe sprzężonym ciśnieniem cząstkowym O₂, dyfuzją gazową w porach (ε/τ)(1−s_w)^2,5, oporem gazowym przeliczonym na fazę ciekłą H_cc·R_gas oraz oporem zwilżonej warstwy katalizatora i zalanych porów.',
    },
    signConvention: {
      en: 'j_lim,O2 > 0 normalized to projected cathode area A_c; total cathode current bound is I_lim,O2 = j_lim,O2 · A_c.',
      pl: 'j_lim,O2 > 0 normalizowane do rzutowanej powierzchni katody A_c; granica prądu katody wynosi I_lim,O2 = j_lim,O2 · A_c.',
    },
    numericalMethod: {
      en: 'Closed-form evaluation in computeCathodeO2Transport (with GasLiquidTransport.henryDimensionlessO2, dO2AirM2PerS, dO2WaterM2PerS in constants.ts); research override cathode.limitingCurrentDensityApm2 overrides j_lim,O2 directly (and gdl.* overrides adjust L_gdl, ε_gdl, τ_gdl, s_w, δ_cl).',
      pl: 'Bezpośrednie obliczenie w computeCathodeO2Transport (z funkcjami GasLiquidTransport.henryDimensionlessO2, dO2AirM2PerS, dO2WaterM2PerS w constants.ts); nadpisanie cathode.limitingCurrentDensityApm2 bezpośrednio zadaje j_lim,O2 (a nadpisania gdl.* modyfikują L_gdl, ε_gdl, τ_gdl, s_w, δ_cl).',
    },
    boundaryAndInitialConditions: {
      en: 's_w is a static catalog constant per GDL record (ptfe-0dl = 0.10, ptfe-4dl = 0.12); emits gdl_flooding_risk warning when s_w ≥ 0.70 (engine.ts).',
      pl: 's_w jest statyczną stałą katalogową dla każdego GDL (ptfe-0dl = 0,10; ptfe-4dl = 0,12); emituje ostrzeżenie gdl_flooding_risk dla s_w ≥ 0,70 (engine.ts).',
    },
    limitations: {
      en: 'Known scientific defect (#44): static catalog s_w (ptfe-0dl = 0.10 < ptfe-4dl = 0.12) omits capillary/hydrostatic weeping and catalyst-layer flooding on bare 0-DL cloth, causing simulated 0 DL > 4 DL power (opposite to Cheng et al. 2006).',
      pl: 'Znany defekt naukowy (#44): statyczne s_w (ptfe-0dl = 0,10 < ptfe-4dl = 0,12) pomija przeciekanie hydrostatyczne i zalewanie warstwy katalizatora na gołej tkaninie 0-DL, przez co symulacja daje 0 DL > 4 DL (znak przeciwny do Cheng i in. 2006).',
    },
    provenance: 'calculated',
    verification: 'known_implementation_defect',
    sourceLocator: { file: 'src/simulation/engine.ts', symbol: 'computeCathodeO2Transport' },
    citationIds: ['millington_quirk1961', 'sander2015', 'cheng2006_gdl', 'dong2012'],
    relatedDefectIssues: [44],
  },
  {
    id: 'eq-butler-volmer',
    code: 'Eq. 7',
    sectionId: 'sec-equations-numerical',
    title: {
      en: 'Asymmetric Single-Electron RDS (n_rds = 1) Butler–Volmer & Catalyst Loading Utilization',
      pl: 'Niesymetryczna kinetyka Butlera–Volmera (n_rds = 1) i wykorzystanie obciążenia katalizatora',
    },
    topologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
    fidelities: ['L1', 'L2'],
    formulaLines: [
      'j = i_0,eff · [ exp(α · f · η) − exp(−(1 − α) · f · η) ],   where f = F / (R · T)  (n_rds = 1)',
      'Exact Tafel slope:  b(T) = ln(10) · R · T / (α · F)  [V/dec]  (= 59.16 / α mV/dec at 25 °C)',
      'Catalyst loading factor:  f_load(L) = [L / (L + L_half)] / [L_ref / (L_ref + L_half)]   (Pt/C L_half = 0.15 mg/cm²)',
      'Coated cathode parallel BV:  j_c(η_c) = j_sup(η_c) + f_load(L) · j_cat,ref(η_c)',
      '  i_0,sup,eff = i_0,sup · f_Arr(T, E_a,ORR) · √(p_O2 / p_O2,ref),   i_0,cat,eff = i_0,cat · f_Arr(T, E_a,ORR) · √(p_O2 / p_O2,ref)',
      'Anode L1:  i_0,an,eff(I) = i_0,an · f_bioAccess · (18.0 · f_Arr,an(T)) · [f_bio,act · max(0.05, α_acc) · max(10⁻⁴, f_sub) · f_act,mic · f_pH · f_O2,inh(I)]',
      'η_conc,c = −(R·T / (α_c · F)) · ln(1 − min(0.999, j_c / j_lim,O2))',
    ],
    symbolDefinitions: [
      { symbol: 'α, α_c', unit: '1', meaning: { en: 'Charge transfer coefficient (0.1–0.9); active in BOTH L1 and L2 (n_rds = 1)', pl: 'Współczynnik przeniesienia ładunku (0,1–0,9); aktywny w L1 i L2 (n_rds = 1)' } },
      { symbol: 'L, L_ref, L_half', unit: 'mg/cm²', meaning: { en: 'Active, reference, and half-saturation catalyst loading (Pt/C L_half = 0.15 mg/cm²)', pl: 'Bieżące, referencyjne i połowiczne obciążenie katalizatora (Pt/C L_half = 0,15 mg/cm²)' } },
      { symbol: '18.0 · f_bio,act', unit: '1', meaning: { en: 'Illustrative conductive multi-layer biofilm i_0 scaling factor (note: f_Monod(S) enters I_supply,bio, NOT i_0,an,eff)', pl: 'Poglądowy mnożnik aktywności wielowarstwowego biofilmu przewodzącego (uwaga: f_Monod(S) wchodzi do I_supply,bio, a NIE do i_0,an,eff)' } },
    ],
    derivationAndRationale: {
      en: 'Using n_rds = 1 (single-electron rate-determining step) yields realistic Tafel slopes (~118 mV/dec for α = 0.5) instead of unrealistically steep 4-electron slopes (~30 mV/dec). Coated cathodes solve parallel support + catalyst Butler–Volmer (recovering bare support smoothly at L = 0) with √(p_O2/p_O2,ref) kinetic scaling and separate concentration overpotential −(RT/(α_c·F))·ln(1 − min(0.999, j_c/j_lim,O2)).',
      pl: 'Zastosowanie n_rds = 1 (jednoelektronowy etap limitujący) daje realistyczne nachylenia Tafela (~118 mV/dek dla α = 0,5) zamiast nierealistycznie stromych nachyleń 4-elektronowych (~30 mV/dek). Katody powlekane rozwiązują równoległe równanie BV podłoża i katalizatora (gładko odzyskując gołe podłoże przy L = 0) ze skalowaniem √(p_O2/p_O2,ref) oraz osobnym nadpotencjałem stężeniowym −(RT/(α_c·F))·ln(1 − min(0,999, j_c/j_lim,O2)).',
    },
    signConvention: {
      en: 'η_act,a ≥ 0 shifts anode potential positively (E_an,op = E_an,eq + η_act,a); η_act,c, η_conc,c ≥ 0 shift cathode potential negatively (E_cat,op = E_cat,eq − η_act,c − η_conc,c).',
      pl: 'η_act,a ≥ 0 przesuwa potencjał anody dodatnio (E_an,op = E_an,eq + η_act,a); η_act,c, η_conc,c ≥ 0 przesuwają potencjał katody ujemnie (E_cat,op = E_cat,eq − η_act,c − η_conc,c).',
    },
    numericalMethod: {
      en: 'Kinetics.invertAsymmetricButlerVolmer & Kinetics.invertParallelCathodeButlerVolmer (bracketed Newton–Raphson, tol 10⁻¹²).',
      pl: 'Kinetics.invertAsymmetricButlerVolmer oraz Kinetics.invertParallelCathodeButlerVolmer (przedziałowy Newton–Raphson, tol 10⁻¹²).',
    },
    boundaryAndInitialConditions: {
      en: 'If i_0,an,eff → 0 (abiotic X = 0 or incompatible substrate), current collapses smoothly to 0 A. At L = 0, coated cathode recovers bare carbon cloth support identically.',
      pl: 'Gdy i_0,an,eff → 0 (abiotyczne X = 0 lub niezgodny substrat), prąd dąży gładko do 0 A. Przy L = 0 katoda powlekana dokładnie odtwarza gołe podłoże z tkaniny węglowej.',
    },
    limitations: {
      en: 'Stale "symmetric L1 BV" notes in materials.ts have been corrected (#57 resolved). Cathode O₂ reaction order p = 0.5 vs p = 1.0 and 2e⁻ peroxide ORR remain open (#27).',
      pl: 'Nieaktualne notatki o „symetrycznym BV w L1” w materials.ts zostały poprawione (#57 naprawione). Rząd reakcji względem O₂ (p = 0,5 vs p = 1,0) oraz ścieżka 2e⁻ H₂O₂ pozostają otwarte (#27).',
    },
    provenance: 'assumed_illustrative',
    verification: 'source_verified',
    sourceLocator: { file: 'src/simulation/constants.ts', symbol: 'Kinetics.invertAsymmetricButlerVolmer / invertParallelCathodeButlerVolmer / catalystLoadingUtilizationFactor' },
    citationIds: ['bard_faulkner2001', 'cheng2006_pt_loading'],
    relatedDefectIssues: [27, 44, 57],
  },
  {
    id: 'eq-l1-operating-point',
    code: 'Eq. 8',
    sectionId: 'sec-equations-numerical',
    title: {
      en: 'Coupled L1 Operating Point & Decoupled ORR vs Parasitic O₂ Crossover',
      pl: 'Sprzężony punkt pracy L1 oraz rozdzielenie ORR od pasożytniczej dyfuzji O₂',
    },
    topologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
    fidelities: ['L1'],
    formulaLines: [
      'Solve F(I) = E_rev − η_act,a(I) − η_act,c(I) − η_conc,c(I) − I·(R_ohmic + R_ext) = 0',
      'Subject to  0 ≤ I ≤ min(I_supply,bio,  0.999 · I_lim,O2)   (TRANSPORT_PLATEAU_FRACTION = 0.999)',
      'Cathode ORR O₂ flux (electrochemical):  ṅ_O2,ORR = I / (4 · F)   [mol O₂/s]',
      'Parasitic O₂ crossover into anode:      ṅ_O2,cross = k_O2,eff · A_c · C_O2,cat,surf   [mol O₂/s]',
      'Voltage balance residual:               r_V = E_rev − (V_term + η_act,a + η_act,c + η_ohmic + η_conc)',
    ],
    symbolDefinitions: [
      { symbol: 'I_supply,bio', unit: 'A', meaning: { en: 'Max electrogenic electron supply bound (4F/M_O2)·r_an,cap·(1 − Y_e)', pl: 'Maksymalna wydajność elektronowa biofilmu (4F/M_O2)·r_an,cap·(1 − Y_e)' } },
      { symbol: 'k_O2,eff', unit: 'm/s', meaning: { en: 'Series combination of separator k_O2,mem and spacing-dependent aqueous diffusion D_O2/d_ac (air-cathode)', pl: 'Złożenie szeregowe k_O2,mem separatora i dyfuzji wodnej D_O2/d_ac (katoda powietrzna)' } },
      { symbol: 'r_V', unit: 'V', meaning: { en: 'Exposed voltage conservation residual (0 at interior converged root; >0 if current-clamped)', pl: 'Jawne residuum bilansu napięć (0 w zbieżnym punkcie wewnętrznym; >0 przy ograniczeniu prądu)' } },
    ],
    derivationAndRationale: {
      en: 'Finds the single physically consistent cell current satisfying Kirchhoff voltage balance across both half-cells and external load, while keeping beneficial ORR oxygen consumption strictly separate from parasitic O₂ crossover that consumes COD aerobically and inhibits strict anaerobes.',
      pl: 'Wyznacza jeden spójny fizycznie prąd spełniający bilans napięć Kirchhoffa dla obu półogniw i obciążenia zewnętrznego, utrzymując ścisłe rozdzielenie użytecznego zużycia O₂ w ORR od pasożytniczego przenikania O₂ do anody.',
    },
    signConvention: {
      en: 'Positive F(0) guarantees an interior or bound-constrained root I ≥ 0; if F(0) ≤ 0, solver returns status no_feasible_solution with I = 0.',
      pl: 'Dodatnie F(0) gwarantuje pierwiastek I ≥ 0; jeśli F(0) ≤ 0, solver zwraca status no_feasible_solution i I = 0.',
    },
    numericalMethod: {
      en: 'Monotone bisection + safeguarded Newton–Raphson on [0, I_max] to |F(I)| < 10⁻¹¹ V (max 80 iterations).',
      pl: 'Monotoniczna bisekcja + zabezpieczony Newton–Raphson na [0, I_max] do |F(I)| < 10⁻¹¹ V (maks. 80 iteracji).',
    },
    boundaryAndInitialConditions: {
      en: 'At R_ext = ∞ (OCV), returns I = 0, V_term = E_rev, solverStatus = "open_circuit", zero electrogenic COD flux, while parasitic O₂ crossover and competing anaerobic fermentation still remain active in Band 2.',
      pl: 'Dla R_ext = ∞ (OCV) zwraca I = 0, V_term = E_rev, solverStatus = "open_circuit", zerowy strumień elektrogenny ChZT, przy wciąż aktywnej dyfuzji O₂ i fermentacji w Paśmie 2.',
    },
    limitations: {
      en: 'Well-mixed bulk anolyte (no spatial concentration or potential gradients inside anode — use L2 for porous spatial fields).',
      pl: 'Idealnie wymieszany anolit (brak przestrzennych gradientów stężenia i potencjału w anodzie — dla pól przestrzennych użyj L2).',
    },
    provenance: 'calculated',
    verification: 'source_verified',
    sourceLocator: { file: 'src/simulation/engine.ts', symbol: 'evaluateCircuit (L1 branch)' },
    citationIds: ['logan2006', 'kim2007'],
  },
  {
    id: 'eq-biofilm-ode',
    code: 'Eq. 9',
    sectionId: 'sec-equations-numerical',
    title: {
      en: '4-State Biofilm Dynamics & Closed 3-Pathway COD Mass Balance (Band 2)',
      pl: 'Czterostanowa dynamika biofilmu i zamknięty 3-ścieżkowy bilans masy ChZT (Pasmo 2)',
    },
    topologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
    fidelities: ['L1', 'L2'],
    formulaLines: [
      'Total COD sink:   ṁ_COD,tot = ṁ_1,elec + ṁ_2,aer + ṁ_3,nonEET   [kg COD/s]',
      'Growth headroom:  h_grow = clamp(1 − (X_bio,act + X_bio,inact)/X_bio,max, 0, 1),   y_eff = clamp(Y · h_grow, 0, 0.9),   f_an,e = 1 − y_eff',
      'Pathway 1 (Electrogenic, 0 at OCV):  ṁ_1,far = M_O2·I/(4F),   ṁ_1,elec = ṁ_1,far / f_an,e,   ṁ_1,growth = ṁ_1,elec · y_eff',
      'Pathway 2 (Aerobic O₂ crossover):    ṁ_2,aer = min(r_aer,cap,  M_O2 · ṅ_O2,cross)',
      'Pathway 3 (Competing anaerobic):     ṁ_3,nonEET = k_nonEET · X_tot · V_liq · [S/(K_S + S)] · f_bio(T,pH)',
      'Mass balance ODE:  V_liq · dS/dt = Q·(S_in − S) − ṁ_COD,tot',
      'Attached active biofilm:   dX_bio,act/dt = (ṁ_1,growth / A_a) + r_attach − (b_d + r_detach)·X_bio,act',
      'Attached inactive/EPS:     dX_bio,inact/dt = f_inert·b_d·X_bio,act − r_detach,inact·X_bio,inact',
      'Biofilm thickness:         δ_b = (X_bio,act + X_bio,inact) / ρ_bio   (ρ_bio = 40 kg COD/m³)',
      'Instantaneous stoichiometry closure:  CE_inst = ṁ_1,far / ṁ_COD,tot,   Y_inst = ṁ_1,growth / ṁ_COD,tot,   CE_inst + Y_inst ≤ 1',
    ],
    symbolDefinitions: [
      { symbol: 'X_bio,act, X_bio,inact', unit: 'kg/m²', meaning: { en: 'Attached active electrogenic & inactive/EPS biofilm per projected anode area', pl: 'Aktywny biofilm elektrogenny oraz nieaktywna warstwa EPS na m² anody' } },
      { symbol: 'X_susp', unit: 'kg/m³', meaning: { en: 'Suspended planktonic biomass concentration', pl: 'Stężenie zawieszonej biomasy planktonicznej' } },
      { symbol: 'α_acc', unit: '1', meaning: { en: 'Physiological acclimation state ∈ [0, 1] relaxing toward 1 over startup', pl: 'Stan aklimatyzacji fizjologicznej ∈ [0, 1] rosnący podczas rozruchu' } },
      { symbol: 'δ_b', unit: 'm', meaning: { en: 'Physical biofilm thickness (strictly distinct from anode thickness L_a)', pl: 'Fizyczna grubość biofilmu (ściśle odrębna od grubości anody L_a)' } },
    ],
    derivationAndRationale: {
      en: 'Enforces exact electron and COD conservation: every kilogram of biodegradable COD removed enters exactly one of three disjoint sinks (faradaic current + attached biofilm growth, aerobic crossover oxidation, or competing anaerobic fermentation/methanogenesis). Eliminates historical CE > 100% and uncoupled biomass-growth artifacts.',
      pl: 'Wymusza ścisłe zachowanie elektronów i ChZT: każdy usunięty kilogram biodegradowalnego ChZT trafia do dokładnie jednej z trzech rozłącznych ścieżek (prąd faradajowski + przyrost biofilmu, utlenianie tlenowe po dyfuzji O₂ lub konkurencyjna fermentacja/metanogeneza). Eliminuje błędy CE > 100% i niesprzężony wzrost biomasy.',
    },
    signConvention: {
      en: 'Cumulative mass-balance residual r_M = (S_0·V_liq + COD_in) − (S·V_liq + COD_out + COD_consumed) tracks exact numerical conservation.',
      pl: 'Skumulowane residuum bilansu masy r_M = (S_0·V_liq + ChZT_in) − (S·V_liq + ChZT_out + ChZT_zużyte) mierzy ścisłość numeryczną.',
    },
    numericalMethod: {
      en: 'L1 uses classical 4th-order Runge–Kutta (RK4) with automatic 12-substep refinement whenever a step approaches S → 0 or crosses the C⁰ aerobic/supply kink; L2 uses 8-substep 2nd-order Runge–Kutta (RK2/midpoint).',
      pl: 'L1 stosuje klasyczną metodę Rungego–Kutty 4. rzędu (RK4) z automatycznym podziałem na 12 podkroków w pobliżu S → 0 lub załamania C⁰; L2 używa 8-podkrokowej metody RK2 (punktu środkowego).',
    },
    boundaryAndInitialConditions: {
      en: 'Three Band 2 startup profiles (fresh ~2.5 µm, partial ~28 µm [(8.0×10⁻⁴ + 3.2×10⁻⁴)/40], mature ~65 µm) plus developed-biofilm Band 1 reference state (~65 µm, acclimation 1.0 — explicitly NOT a computed steady state).',
      pl: 'Trzy profile startowe Pasma 2 (świeży ~2,5 µm, częściowy ~28 µm [(8,0×10⁻⁴ + 3,2×10⁻⁴)/40], dojrzały ~65 µm) oraz stan referencyjny rozwiniętego biofilmu Pasma 1 (~65 µm, aklimatyzacja 1,0 — jawnie NIE jest obliczonym stanem ustalonym).',
    },
    limitations: {
      en: 'Dynamic bulk pH drift, soluble fermentation intermediates (VFAs/H₂), and multi-species guild competition are not modeled. Instantaneous Band 1 CE differs from fed-batch cycle-integrated literature CE (#44).',
      pl: 'Dynamiczny dryf pH w objętości, pośrednie produkty fermentacji (LKT/H₂) i konkurencja wielu gildii nie są modelowane. Chwilowe CE w Paśmie 1 różni się od całkowanego po cyklu CE z literatury (#44).',
    },
    provenance: 'assumed_illustrative',
    verification: 'source_verified',
    sourceLocator: { file: 'src/simulation/engine.ts', symbol: 'stepSimulation / createDevelopedReferenceState' },
    citationIds: ['marcus2007', 'logan2006'],
    relatedDefectIssues: [43, 44],
  },
  {
    id: 'eq-stabilization',
    code: 'Eq. 10',
    sectionId: 'sec-equations-numerical',
    title: {
      en: 'Dynamic Trajectory Stabilization & Depletion Criteria',
      pl: 'Kryteria stabilizacji trajektorii czasowej i wyczerpania substratu',
    },
    topologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
    fidelities: ['L1', 'L2'],
    formulaLines: [
      'Depleted if S / S_0 ≤ 0.02 (2% remaining COD in batch/low-flow)',
      'Too early if t < 48 h (minHours = 48, windowHours = 24)',
      'Stabilized if over trailing 24 h window:',
      '  |ΔV|/V ≤ 1.0%,   |ΔX|/X ≤ 1.0%,   |ΔP|/P ≤ 2.0%,   |ΔS|/S ≤ 2.0%',
    ],
    symbolDefinitions: [
      { symbol: 'minHours, windowHours', unit: 'h', meaning: { en: 'Minimum elapsed time (48 h) and trailing comparison horizon (24 h)', pl: 'Minimalny czas trwania (48 h) i okno porównawcze oceny dryfu (24 h)' } },
      { symbol: 'depletedCodFraction', unit: '1', meaning: { en: 'COD depletion threshold (0.02)', pl: 'Próg wyczerpania ChZT (0,02)' } },
    ],
    derivationAndRationale: {
      en: 'Provides an explicit, auditable operational definition of when a Band 2 dynamic experiment has stopped drifting — preventing users from misinterpreting Band 1 reference snapshots or early transients as steady state.',
      pl: 'Zapewnia jawną, audytowalną definicję zakończenia dryfu eksperymentu w Paśmie 2 — zapobiega myleniu stanu referencyjnego Pasma 1 lub wczesnych stanów przejściowych ze stanem ustalonym.',
    },
    signConvention: {
      en: 'Relative drifts are reported as non-negative percentages [%].',
      pl: 'Dryfy względne raportowane są jako nieujemne wartości procentowe [%].',
    },
    numericalMethod: {
      en: 'Evaluated directly across timestamped HistoryPoint array in evaluateStabilization.',
      pl: 'Obliczane bezpośrednio na tablicy HistoryPoint w funkcji evaluateStabilization.',
    },
    boundaryAndInitialConditions: {
      en: 'Requires t ≥ 48 h and at least two samples spanning 24 h (maxVoltageDriftPct = 1.0%, maxBiomassDriftPct = 1.0%, maxPowerDriftPct = 2.0%, maxCodDriftPct = 2.0%).',
      pl: 'Wymaga t ≥ 48 h oraz co najmniej dwóch próbek oddalonych o 24 h (maxVoltageDriftPct = 1,0%; maxBiomassDriftPct = 1,0%; maxPowerDriftPct = 2,0%; maxCodDriftPct = 2,0%).',
    },
    limitations: {
      en: 'Heuristic operational tolerances; very slow biomass decay tail can still evolve beyond 24 h.',
      pl: 'Heurystyczne progi operacyjne; bardzo wolny ogon zaniku biomasy może wciąż ewoluować po 24 h.',
    },
    provenance: 'assumed_illustrative',
    verification: 'source_verified',
    sourceLocator: { file: 'src/simulation/analytics.ts', symbol: 'evaluateStabilization / DEFAULT_STABILIZATION_CRITERIA' },
    citationIds: [],
  },
  {
    id: 'eq-l2-fvm',
    code: 'Eq. 11',
    sectionId: 'sec-equations-numerical',
    title: {
      en: 'L2 Explicit 1D Porous-Anode Coupled Reaction–Diffusion–Conduction FVM (N = 40)',
      pl: 'Przestrzenny model porowatej anody 1D L2 — sprzężone PDE metodą objętości skończonych FVM (N = 40)',
    },
    topologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
    fidelities: ['L2'],
    formulaLines: [
      'Domain x ∈ [0, L_a] discretized into N = 40 uniform control volumes (Δx = L_a / 40):',
      '  (1) Substrate:   −d/dx [ D_eff,S · dS/dx ] + r\'\'\'_COD(S, C_O2, φ_s − φ_l) = 0',
      '  (2) Pore O₂:     −d/dx [ D_eff,O2 · dC_O2/dx ] + r\'\'\'_O2,aer(S, C_O2) = 0   (r_O2,max,proj = 1.6×10⁻⁷ mol/(m²·s))',
      '  (3) Solid φ_s:   −d/dx [ σ_eff · dφ_s/dx ] = −a_s · j_F(S, C_O2, φ_s − φ_l)',
      '  (4) Pore φ_l:    −d/dx [ κ_eff · dφ_l/dx ] = +a_s · j_F(S, C_O2, φ_s − φ_l)',
      'Effective transport:  ε_l = max(0.05, ε_a − V_bio/V_anode),   D_eff = D·ε_l/τ_a,   κ_eff = σ_elec·ε_l/τ_a',
      'Mass-conserving biofilm distribution w(x) [1/m] normalized so ∫_0^{L_a} w(x) dx = 1',
      'Collector geometries:  back_plate (Dirichlet φ_s(0)=0),  titanium_core_spine (internal Dirichlet φ_s=0 at mSpine=floor(N/2)),  edge_frame (0.65·σ_eff with φ_s(0)=0)',
      'Exact 4-term anode overpotential decomposition (Joule-power ledger):',
      '  η_an,tot = η_BV,a + η_ohm,s + η_ion,l + η_conc,pore   (|sum − η_an,tot| < 10⁻¹² V)',
    ],
    symbolDefinitions: [
      { symbol: 'S(x), C_O2(x)', unit: 'kg/m³, mol/m³', meaning: { en: 'Local pore COD and dissolved O₂ concentration profiles', pl: 'Lokalne profile ChZT i rozpuszczonego O₂ w porach' } },
      { symbol: 'φ_s(x), φ_l(x)', unit: 'V vs SHE, V', meaning: { en: 'Local solid matrix electronic potential and pore electrolyte ionic potential', pl: 'Lokalny potencjał matrycy stałej (Δφ_s) oraz potencjał elektrolitu porowego (Δφ_l)' } },
      { symbol: 'a_s · j_F(x)', unit: 'A/m³', meaning: { en: 'Local volumetric Faradaic anodic current source (asymmetric n_rds=1 BV)', pl: 'Lokalna objętościowa gęstość prądu faradajowskiego (niesymetryczny BV n_rds=1)' } },
      { symbol: 'w(x)', unit: '1/m', meaning: { en: 'Penetration-weighted biofilm density distribution satisfying ∫ w(x) dx = 1', pl: 'Ważony rozkład gęstości biofilmu spełniający ∫ w(x) dx = 1' } },
      { symbol: 'ε_l, τ_a, σ_eff', unit: '1, 1, S/m', meaning: { en: 'Biofilm-reduced pore porosity, tortuosity, and porous matrix conductivity', pl: 'Efektywna porowatość po zajęciu przez biofilm, krętość i przewodność matrycy' } },
    ],
    derivationAndRationale: {
      en: 'Resolves internal trade-offs of thick 3D porous anodes (felt, foam, brush): deeper pores add volumetric electroactive area a_s·L_a, but suffer substrate depletion, pore ionic potential drop Δφ_l, solid matrix ohmic drop Δφ_s, and biofilm pore occlusion. Biofilm mass is conserved identically against L1, and total anode overpotential is decomposed via an exact current-weighted Joule-power ledger into BV activation, matrix ohmic, pore ionic, and pore substrate concentration losses.',
      pl: 'Rozwiązuje wewnętrzne kompromisy grubych porowatych anod 3D (filc, pianka, szczotka): grubsza anoda zwiększa objętościową powierzchnię aktywną a_s·L_a, ale wprowadza wyczerpanie substratu, spadek jonowy w porach Δφ_l, spadek w matrycy Δφ_s oraz zatykanie porów przez biofilm. Masa biofilmu jest dokładnie zachowana względem L1, a całkowity nadpotencjał anody rozkładany jest na 4 składowe (BV, matryca, pory jonowe, stężenie w porach).',
    },
    signConvention: {
      en: 'x = 0 is the backing/collector face; x = L_a is the cathode-facing anolyte face (φ_l(L_a) = 0 reference). Positive j_F transfers electrons from biofilm to solid matrix and protons into pore electrolyte.',
      pl: 'x = 0 to strona tylna/kolektora; x = L_a to strona od anolitu/katody (odniesienie φ_l(L_a) = 0). Dodatnie j_F przekazuje elektrony do matrycy stałej, a protony do elektrolitu porowego.',
    },
    numericalMethod: {
      en: 'Cell-centered 1D FVM (N = 40) solved by damped Newton–Raphson with exact 4×4 block-tridiagonal Thomas factorization (inner tol 10⁻¹⁰), coupled to outer circuit bisection/secant solver for terminal anode potential φ_col.',
      pl: 'Objętości skończone FVM 1D (N = 40) rozwiązywane tłumioną metodą Newtona–Raphsona z dokładną faktoryzacją blokowo-trójprzekątniową Thomasa 4×4 (tol 10⁻¹⁰), sprzężone z zewnętrznym solverem obwodu dla φ_col.',
    },
    boundaryAndInitialConditions: {
      en: 'At x = L_a: Robin mass-transfer boundary for S and C_O2 (external film k_m), Dirichlet φ_l(L_a) = 0, zero solid flux dφ_s/dx = 0. At x = 0: zero flux for 1 active face, or Robin S/C_O2 for 2 active faces (warning back_plate_two_active_faces when incompatible). Solid Dirichlet anchor φ_s = 0 sits at x = 0 (back_plate, edge_frame with 0.65·σ_eff) or internal cell interface mSpine = max(1, floor(N/2)) (titanium_core_spine).',
      pl: 'Dla x = L_a: warunek Robina dla S i C_O2 (warstwa graniczna k_m), Dirichlet φ_l(L_a) = 0, zerowy strumień elektronowy dφ_s/dx = 0. Dla x = 0: zerowy strumień dla 1 aktywnej strony lub Robin dla 2 stron. Kotwica Dirichleta φ_s = 0 leży w x = 0 (back_plate, edge_frame z 0,65·σ_eff) lub wewnątrz w węźle mSpine = max(1, floor(N/2)) (titanium_core_spine).',
    },
    limitations: {
      en: 'Both #57 items are now resolved: CircuitOutputs & LossBreakdown expose the exact 4-term L2 anode overpotential decomposition (keeping legacy anodeActivationLossV = anodeTotalOverpotentialV for 4-term Kirchhoff compatibility), and resolveAnodePorousProperties preserves user override provenance status in porousPropertyProvenance. Local pore pH gradient, advection inside pores, and wet-lab felt thickness calibration (#43) remain open.',
      pl: 'Oba punkty #57 zostały naprawione: CircuitOutputs i LossBreakdown udostępniają dokładny 4-składnikowy rozkład nadpotencjału anody L2 (przy zachowaniu zgodności wstecznej anodeActivationLossV = anodeTotalOverpotentialV), a resolveAnodePorousProperties zachowuje status pochodzenia nadpisań w porousPropertyProvenance. Lokalny gradient pH, adwekcja w porach i kalibracja laboratoryjna (#43) pozostają otwarte.',
    },
    provenance: 'calculated',
    verification: 'source_verified',
    sourceLocator: { file: 'src/simulation/l2PorousAnode.ts', symbol: 'solveL2PorousAnodeOperatingPoint' },
    citationIds: ['marcus2007', 'ahn2013', 'logan2007_brush'],
    relatedDefectIssues: [43, 57],
  },
  {
    id: 'eq-limiting-diagnosis',
    code: 'Eq. 12',
    sectionId: 'sec-equations-numerical',
    title: {
      en: 'Polarization Sweep, Cathode Tafel Diagnostics & −10% Counterfactual Limiting Mechanism',
      pl: 'Krzywa polaryzacji, diagnostyka Tafela katody i kontrfaktyczna identyfikacja ograniczenia (−10%)',
    },
    topologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
    fidelities: ['L0', 'L1', 'L2'],
    formulaLines: [
      'Polarization grid: 48 (L1) / 20 (L2) log-spaced loads R_ext ∈ [2 Ω, 50 kΩ] + active R_ext + OCV (∞) + golden-section R_opt refinement (22 L1 / 14 L2 iters)',
      'Load matching fraction:  f_match = P_op / P_max ∈ [0, 1],   R_ratio = R_ext / R_opt',
      'Counterfactual −10% relief sensitivity for mechanism k:',
      '  ΔP_k (%) = 100 · [ P(relief_k = −10%) − P_op ] / P_op',
      'Mechanisms tested: ohmic (0.9×R_ohmic), cathode kinetic (0.9×η_act,c), anode kinetic (0.9×η_act,a),',
      '  O₂ transport (j_lim/0.9), biological supply (I_supply/0.9), L2 porous transport (D_eff,σ_eff,κ_eff/0.9)',
    ],
    symbolDefinitions: [
      { symbol: 'P_max, R_opt', unit: 'mW/m², Ω', meaning: { en: 'Quasi-steady peak anode-normalized power & optimal load', pl: 'Quasi-ustalona maksymalna gęstość mocy i optymalna rezystancja' } },
      { symbol: 'ΔP_k', unit: '%', meaning: { en: 'Exact solver-evaluated marginal power gain under −10% relief of loss k', pl: 'Dokładna procentowa zmiana mocy po zmniejszeniu straty k o 10%' } },
    ],
    derivationAndRationale: {
      en: 'Strictly separates directly observed voltage drops (observedLossLedger) from inferred limiting bottlenecks (primaryMechanism). Running actual solver counterfactuals explains quantitatively why changing a non-limiting parameter yields small power shifts.',
      pl: 'Ściśle rozdziela obserwowane spadki napięcia (observedLossLedger) od wnioskowanego wąskiego gardła (primaryMechanism). Kontrfaktyczne ponowne uruchomienia solvera ilościowo wyjaśniają, dlaczego zmiana parametru nielimitującego daje niewielką zmianę mocy.',
    },
    signConvention: {
      en: 'Positive ΔP_k means relieving mechanism k increases power at the current fixed external load.',
      pl: 'Dodatnie ΔP_k oznacza, że osłabienie straty k zwiększa moc przy bieżącym stałym obciążeniu zewnętrznym.',
    },
    numericalMethod: {
      en: 'Direct re-evaluation of evaluateCircuit with CircuitCounterfactualRelief multipliers; never fits heuristics.',
      pl: 'Bezpośrednie ponowne wywołanie evaluateCircuit z mnożnikami CircuitCounterfactualRelief; bez heurystyk.',
    },
    boundaryAndInitialConditions: {
      en: 'In L0, biological/kinetic/transport counterfactuals return null (unavailable); cathode Tafel diagnostic sets available = false.',
      pl: 'W L0 kontrfaktyczne testy biologii/kinetyki/transportu zwracają null (niedostępne); diagnostyka Tafela katody ustawia available = false.',
    },
    limitations: {
      en: 'Evaluated at fixed operating state (quasi-steady); does not capture long-term biofilm adaptation to a new load.',
      pl: 'Oceniane dla ustalonego stanu pracy (quasi-ustalone); nie obejmuje długoterminowej adaptacji biofilmu do nowego obciążenia.',
    },
    provenance: 'calculated',
    verification: 'source_verified',
    sourceLocator: { file: 'src/simulation/analytics.ts', symbol: 'diagnoseLimitingMechanism / analyzePolarizationCurve' },
    citationIds: ['bard_faulkner2001'],
  },
  {
    id: 'eq-uncertainty-lhs',
    code: 'Eq. 13',
    sectionId: 'sec-equations-numerical',
    title: {
      en: 'Sourced Uncertainty Propagation (Triangular Latin Hypercube Sampling & Spearman ρ_S)',
      pl: 'Propagacja niepewności źródłowej (próbkowanie LHS o rozkładzie trójkątnym i ρ_S Spearmana)',
    },
    topologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
    fidelities: ['L1', 'L2'],
    formulaLines: [
      'Stratified LHS on u_{i,j} ∈ [(π_j(i) + ξ)/N, (π_j(i) + 1)/N)  (Mulberry32 deterministic PRNG, N ∈ [32, 160])',
      'Linear triangular inverse CDF on [a, m, b] (strictly linear — no log-triangular branch):',
      '  x(u) = a + √(u·(b − a)·(m − a))  for u < (m − a)/(b − a);   b − √((1 − u)·(b − a)·(b − m))  otherwise',
      'Outputs: P10, P50, P90 quantile envelopes (linear interpolation) + Spearman rank correlation ρ_S',
    ],
    symbolDefinitions: [
      { symbol: 'a, m, b', unit: 'SI', meaning: { en: 'Catalog/literature sourced lower bound, nominal mode, and upper bound', pl: 'Źródłowa granica dolna, wartość nominalna (moda) i granica górna' } },
      { symbol: 'N', unit: '1', meaning: { en: 'Sample count clamped to N ∈ [32, 160] (runSourcedUncertaintyAnalysis)', pl: 'Liczba próbek ograniczona do N ∈ [32; 160] (runSourcedUncertaintyAnalysis)' } },
      { symbol: 'ρ_S', unit: '1', meaning: { en: 'Monotonic rank correlation between parameter j and power/voltage/CE', pl: 'Monotoniczna korelacja rangowa między parametrem j a mocą/napięciem/CE' } },
    ],
    derivationAndRationale: {
      en: 'Samples ONLY parameters carrying explicit catalog or custom-anode uncertainty ranges using linear triangular LHS (cathode α_c, GDL ε/τ/L/s_w/δ_cl/ASR, membrane ASR, electrolyte E_a,σ, microbe activity, anode i_0,a in L1/L2, and L2 porous anode ε/τ/a_s/σ_eff). Every non-sampled parameter (including L2 porous custom parameters while in L1, unranged quantities, or unmodeled k_O2) is listed explicitly in excludedParameters — never silently dropped — and sampled overrides preserve their actual source provenance status.',
      pl: 'Próbkuje WYŁĄCZNIE parametry posiadające jawne zakresy niepewności w katalogu lub własnym profilu anody metodą liniowego trójkątnego LHS (katoda α_c, GDL ε/τ/L/s_w/δ_cl/ASR, ASR membrany, E_a,σ elektrolitu, aktywność mikroorganizmu, i_0,a anody w L1/L2 oraz porowate ε/τ/a_s/σ_eff anody w L2). Każdy parametr niepróbkowany (np. porowate parametry anody w L1 lub brak zakresu) trafia jawnie do excludedParameters i zachowuje rzeczywisty status pochodzenia.',
    },
    signConvention: {
      en: 'ρ_S ∈ [−1, +1]; positive ρ_S indicates increasing the parameter monotonically increases the target output.',
      pl: 'ρ_S ∈ [−1, +1]; dodatnie ρ_S oznacza, że wzrost parametru monotonicznie podnosi wynik wyjściowy.',
    },
    numericalMethod: {
      en: 'Deterministic seeded Mulberry32 PRNG inside compute.worker.ts with cooperative progress reporting and cancellation.',
      pl: 'Deterministyczny generator Mulberry32 z ziarnem w compute.worker.ts z raportowaniem postępu i anulowaniem.',
    },
    boundaryAndInitialConditions: {
      en: 'Requires active fidelity L1 or L2; routes separator uncertainty through resolveMembraneSeparator.',
      pl: 'Wymaga poziomu modelu L1 lub L2; niepewność separatora kieruje przez resolveMembraneSeparator.',
    },
    limitations: {
      en: 'Propagates prior literature/catalog parameter ranges, NOT empirical posterior error bars or structural model discrepancy (#43, #44).',
      pl: 'Propaguje literaturowe/katalogowe zakresy parametrów, a NIE empiryczne słupki błędu a posteriori ani błąd strukturalny modelu (#43, #44).',
    },
    provenance: 'calculated',
    verification: 'source_verified',
    sourceLocator: { file: 'src/simulation/uncertainty.ts', symbol: 'runSourcedUncertaintyAnalysis / mapUnitToSourcedSample' },
    citationIds: [],
  },
  {
    id: 'eq-calibration-wls',
    code: 'Eq. 14',
    sectionId: 'sec-equations-numerical',
    title: {
      en: 'Bounded Multi-Start Levenberg–Marquardt WLS Calibration, Fisher Identifiability & Student-t 95% CIs',
      pl: 'Ograniczona wielostartowa kalibracja WLS Levenberga–Marquardta, identyfikowalność Fishera i przedziały ufności t-Studenta 95%',
    },
    topologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
    fidelities: ['L1', 'L2'],
    formulaLines: [
      'Weighted Least Squares objective:  χ²(θ) = Σ_i [ (y_pred,i(θ) − y_obs,i) / σ_i ]²   (training split only)',
      'Damped LM normal step:  (Jᵀ W J + λ · diag(Jᵀ W J)) · Δθ = −Jᵀ W r   with box-projection θ ∈ [θ_min, θ_max]',
      'Fisher information matrix:  F = Jᵀ W J,   condition number κ_F = λ_max(F) / λ_min(F)   (Jacobi eigensolver)',
      'Parameter covariance & 95% CI:  Cov(θ) = s² · F⁻¹,   s² = χ² / max(1, n_obs − p),   CI_95 = θ̂ ± t_{0.975, dof} · √Cov_{jj}',
    ],
    symbolDefinitions: [
      { symbol: 'θ', unit: 'SI/mult', meaning: { en: 'Selected identifiable subset (max 3–4 params; non-identifiable biology locked)', pl: 'Wybrany identyfikowalny podzbiór (maks. 3–4 parametry; nieidentyfikowalna biologia zablokowana)' } },
      { symbol: 'κ_F', unit: '1', meaning: { en: 'Fisher condition number flagging collinear/weakly identifiable subsets', pl: 'Wskaźnik uwarunkowania macierzy Fishera wykrywający współliniowość parametrów' } },
      { symbol: 't_{0.975, dof}', unit: '1', meaning: { en: 'Exact Student-t 95% critical quantile (studentT95)', pl: 'Dokładny kwantyl 95% rozkładu t-Studenta (studentT95)' } },
    ],
    derivationAndRationale: {
      en: 'Prevents overparameterized curve fitting by locking unidentifiable biological parameters on polarization-only datasets, excluding excluded rows prior to aggregation, synchronizing geometry dimensions to metadata.volumeM3 with axial length ≥ spacingM in buildGroupEvaluationConfig, enforcing strict train vs held-out validation splits, computing applicability domain envelopes, and binding every report to immutable config+dataset identity.',
      pl: 'Zapobiega nadmiernej parametryzacji poprzez blokowanie nieidentyfikowalnych parametrów biologicznych dla samych krzywych polaryzacji, wykluczanie wierszy odrzuconych przed agregacją, synchronizację wymiarów geometrycznych z metadata.volumeM3 przy długości osiowej ≥ spacingM w buildGroupEvaluationConfig, ścisły podział trening/walidacja, obwiednię dziedziny stosowalności oraz niezmienną sygnaturę konfiguracji i danych.',
    },
    signConvention: {
      en: 'Residual r_i = y_pred,i − y_obs,i (predicted − observed); positive residual / bias means the model overpredicts observation.',
      pl: 'Residuum r_i = y_pred,i − y_obs,i (przewidywane − zmierzone); dodatnie residuum / obciążenie oznacza zawyżanie obserwacji przez model.',
    },
    numericalMethod: {
      en: 'Multi-start bounded Levenberg–Marquardt with central finite-difference Jacobians, exact Jacobi symmetric eigendecomposition, and explicit stale-input identity hashing (buildCalibrationInputIdentity).',
      pl: 'Wielostartowy ograniczony Levenberg–Marquardt z centralnymi różnicami skończonymi dla jakobianu, dokładnym rozkładem własnym Jacobiego i jawnym hashowaniem tożsamości wejść (buildCalibrationInputIdentity).',
    },
    boundaryAndInitialConditions: {
      en: 'Case-sensitive SI CSV importer (rejects ambiguous unit strings like mV vs MV or bare unitless CE columns); rawRows excluded from calibration JSON export by default for lab privacy.',
      pl: 'Importer CSV rozróżniający wielkość liter przedrostków SI (odrzuca niejednoznaczne jednostki mV vs MV oraz nagłówki CE bez jednostki); surowe wiersze rawRows są domyślnie pomijane w eksporcie JSON dla ochrony prywatności.',
    },
    limitations: {
      en: 'A good training fit or synthetic self-recovery test does NOT validate physical accuracy on independent wet-lab cells (#43). Immutable baseConfig dispatch & mismatch settling resolved in #52.',
      pl: 'Dobre dopasowanie treningowe lub test syntetycznego odtwarzania NIE dowodzi poprawności fizycznej na niezależnych ogniwach laboratoryjnych (#43). Przekazywanie niezmiennego baseConfig i rozstrzyganie niezgodności tożsamości naprawione w #52.',
    },
    provenance: 'calculated',
    verification: 'source_verified',
    sourceLocator: { file: 'src/simulation/calibration.ts', symbol: 'runBoundedCalibration / evaluateParameterSubsetIdentifiability' },
    citationIds: [],
    relatedDefectIssues: [43, 52],
  },
] as const;

export const DOC_EQUATIONS_BY_ID: ReadonlyMap<string, DocEquationSpec> = new Map(
  DOC_EQUATIONS.map((eq) => [eq.id, eq])
);
