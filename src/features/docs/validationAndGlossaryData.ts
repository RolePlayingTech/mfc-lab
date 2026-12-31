import { PUBLISHED_LITERATURE_BENCHMARKS } from '../../data/benchmarks/publishedBenchmarks.ts';
import { CORPUS_RANGES } from '../../data/catalogs/corpusRanges.ts';
import {
  ANODE_MATERIALS,
  ANODE_SURFACE_TREATMENTS,
  CATHODE_ASSEMBLY_PRESETS,
  CATHODE_LAYER_TREATMENTS,
  CATHODE_MATERIALS,
  GDL_CATALOG,
  MEMBRANE_MATERIALS,
} from '../../data/catalogs/materials.ts';
import { MICROBE_CATALOG } from '../../data/catalogs/microbes.ts';
import { RESEARCH_OVERRIDE_SPECS } from '../../data/catalogs/provenance.ts';
import { EXPLORE_SCENARIOS } from '../../data/presets.ts';
import {
  PHYSICAL_CONSTANTS,
  SUBSTRATE_THERMODYNAMICS,
} from '../../simulation/constants.ts';
import { INOCULUM_STARTUP_PROFILES } from '../../simulation/engine.ts';
import type {
  DocCoverageRecord,
  DocDefectRecord,
  DocExcludedItem,
  DocGlossaryTerm,
  DocValidationProtocol,
} from './docTypes.ts';
import { mapCatalogStatusToDocProvenance } from './docTypes.ts';
import { DOC_EQUATIONS } from './equationsData.ts';
import { ALL_DOC_QUANTITY_ENTRIES } from './inventoryData.ts';

export const GITHUB_REPO_ISSUES_URL = 'https://github.com/RolePlayingTech/mfc-lab/issues';

/**
 * Complete open defect ledger — faithfully documenting known scientific,
 * catalog, metadata, visual, export, and deployment issues without altering
 * solver behavior in this documentation-only iteration (#55).
 */
export const DOC_DEFECTS: readonly DocDefectRecord[] = [
  {
    issueNumber: 43,
    resolutionState: 'open',
    title: {
      en: 'External independent wet-lab pointwise & longitudinal validation still pending',
      pl: 'Brak niezależnej zewnętrznej walidacji eksperymentalnej (punktowej i czasowej)',
    },
    severity: 'critical',
    category: 'validation_gap',
    statusNote: {
      en: 'Built-in presets and synthetic self-recovery tests are illustrative only; no external independent lab polarization/time-series validation dataset has been verified yet.',
      pl: 'Wbudowane presety i syntetyczne testy odtwarzania są wyłącznie poglądowe; nie przeprowadzono dotąd walidacji na niezależnych punktowych i czasowych danych laboratoryjnych.',
    },
    affectedAnchors: ['sec-overview', 'sec-validation-defects', 'eq-calibration-wls'],
    fileLocators: ['src/data/presets.ts', 'src/simulation/calibration.ts'],
  },
  {
    issueNumber: 44,
    resolutionState: 'open',
    title: {
      en: 'GDL weeping/flooding sign inversion on bare 0-DL cloth (0 DL > 4 DL) & ~2× uncalibrated neutral-pH power offset',
      pl: 'Odwrócenie znaku dla przeciekania/zalewania gołej tkaniny 0-DL (0 DL > 4 DL) i ~2× niekalibrowane zawyżenie mocy',
    },
    severity: 'critical',
    category: 'scientific_model',
    statusNote: {
      en: 'Audited quantitatively in docs/audits/ISSUE_44_GDL_BENCHMARK_DISCREPANCY_AUDIT.md: fixing benchmark CE load matching (1000 Ω fed-batch load instead of ~115 Ω peak R_opt) reconciles Cheng et al. (2006) CE closely (23.7% inst / 21.9% cycle vs 19.1% at 0 DL; 30.6% inst / 28.0% cycle vs 32.0% at 4 DL). Remaining discrepancies are separated into uncalibrated illustrative kinetics (i_0,c = 0.02 A/m², η_conc,c is only 4.6% of 4-DL losses; #43) and unmodeled 0-DL catalyst-layer weeping / anodic O₂ mixed-potential depression (raising s_w alone violates measured k_O2 and CE simultaneously).',
      pl: 'Zaudytowane ilościowo w docs/audits/ISSUE_44_GDL_BENCHMARK_DISCREPANCY_AUDIT.md: dopasowanie obciążenia pomiaru CE (1000 Ω zamiast ~115 Ω dla P_max) zbliża CE do danych Cheng i in. (2006) (23,7% chwil. / 21,9% cykl vs 19,1% dla 0 DL; 30,6% chwil. / 28,0% cykl vs 32,0% dla 4 DL). Pozostałe rozbieżności rozdzielono na niekalibrowaną kinetykę bazową (i_0,c = 0,02 A/m², η_conc,c stanowi tylko 4,6% strat dla 4 DL; #43) oraz niemodelowane przeciekanie 0-DL / depresję mieszanego potencjału anody (samo podniesienie s_w łamie jednocześnie zmierzone k_O2 i CE).',
    },
    affectedAnchors: ['eq-gdl-transport', 'eq-biofilm-ode', 'out-electrical-power', 'sec-validation-defects'],
    fileLocators: [
      'src/simulation/engine.ts',
      'src/data/benchmarks/publishedBenchmarks.ts',
      'docs/audits/ISSUE_44_GDL_BENCHMARK_DISCREPANCY_AUDIT.md',
    ],
  },
  {
    issueNumber: 26,
    resolutionState: 'open',
    title: {
      en: 'Unmodeled separator cation competition & transmembrane pH-splitting power penalty (Liu & Logan 2004)',
      pl: 'Niemodelowana konkurencja kationów w separatorze i spadek mocy od rozszczepienia pH (Liu i Logan 2004)',
    },
    severity: 'high',
    category: 'scientific_model',
    statusNote: {
      en: 'Open scientific limitation: neutral-pH MFCs with Nafion experience large anode-acidification / cathode-alkalization power drops (~262 vs 494 mW/m²) that pure ohmic ASR scaling does not reproduce.',
      pl: 'Otwarte ograniczenie naukowe: ogniwa MFC z Nafionem w neutralnym pH doświadczają silnego spadku mocy przez rozszczepienie pH (~262 vs 494 mW/m²), którego sam opór omowy ASR nie odtwarza.',
    },
    affectedAnchors: ['eq-separator', 'param-membrane-thickness-m', 'param-ph'],
    fileLocators: ['src/simulation/engine.ts', 'src/data/catalogs/materials.ts'],
  },
  {
    issueNumber: 27,
    resolutionState: 'open',
    title: {
      en: 'Remaining electrochemical simplification: 2e⁻/H₂O₂ ORR & O₂ reaction order (carbonate speciation & 4e⁻ Shewanella lactate→acetate implemented)',
      pl: 'Pozostałe uproszczenie elektrochemiczne: 2e⁻/H₂O₂ ORR i rząd reakcji O₂ (specjacja węglanowa i 4e⁻ mleczan→octan Shewanella wdrożone)',
    },
    severity: 'high',
    category: 'scientific_model',
    statusNote: {
      en: 'Two of three #27 mechanisms are now implemented identically across L1 and L2: (1) continuous aqueous carbonate (CO₂(aq)/HCO₃⁻/CO₃²⁻, Harned & Davis 1943 / Harned & Scholes 1941) & weak-acid speciation; (2) 2-pool 4e⁻ incomplete lactate → acetate oxidation for Shewanella & Desulfovibrio (1/3 EET + growth, 2/3 soluble acetate accumulation; Thauer 1977, Lanthier 2008, Watson & Logan 2010, Pinchuk 2011). Remaining open scope: cathode catalysts still share 4e⁻ ORR thermodynamics (O₂ order 0.5) without an explicit 2e⁻/H₂O₂ pathway.',
      pl: 'Dwa z trzech mechanizmów #27 są już wdrożone identycznie w L1 i L2: (1) ciągła wodna specjacja węglanowa (CO₂(aq)/HCO₃⁻/CO₃²⁻, Harned i Davis 1943 / Harned i Scholes 1941) i słabych kwasów; (2) 2-pulowe niepełne utlenianie mleczanu 4e⁻ → octan dla Shewanella i Desulfovibrio (1/3 EET + wzrost, 2/3 akumulacja rozpuszczonego octanu; Thauer 1977, Lanthier 2008, Watson i Logan 2010, Pinchuk 2011). Pozostaje otwarte: katody nadal dzielą termodynamikę 4e⁻ ORR (rząd O₂ = 0,5) bez jawnej ścieżki 2e⁻/H₂O₂.',
    },
    affectedAnchors: ['eq-nernst', 'eq-butler-volmer', 'thermo-lactate', 'thermo-lactate_to_acetate_4e', 'thermo-glucose'],
    fileLocators: ['src/simulation/constants.ts', 'src/simulation/engine.ts', 'src/simulation/l2PorousAnode.ts'],
  },
  {
    issueNumber: 25,
    resolutionState: 'open',
    title: {
      en: 'Physical iOS Safari / Android mobile hardware & real-GPU cross-browser verification pending (#25, #28)',
      pl: 'Oczekuje fizyczna weryfikacja na sprzęcie iOS Safari / Android i realnym GPU (#25, #28)',
    },
    severity: 'info',
    category: 'validation_gap',
    statusNote: {
      en: 'Responsive checks run on Playwright Chromium emulation (SwiftShader); physical Safari/Android touch sign-off and Firefox/WebKit/real-GPU checks (#28) remain open.',
      pl: 'Testy responsywne działają obecnie w emulacji Playwright Chromium (SwiftShader); fizyczna weryfikacja Safari/Android oraz testy Firefox/WebKit/realnego GPU (#28) pozostają otwarte.',
    },
    affectedAnchors: ['sec-overview'],
    fileLocators: ['tests/e2e/mobile-responsive.spec.ts'],
  },
  {
    issueNumber: 56,
    resolutionState: 'resolved',
    title: {
      en: 'Catalog citation & primary value mismatches (Biochar DOI, Roche journal, CMI-7000 k_O2, MR-4 citation, PANI@CNT & Volkov 2021)',
      pl: 'Błędy cytowań i wartości katalogowych (DOI biowęgla, czasopismo Roche, k_O2 CMI-7000, cytat MR-4, PANI@CNT i Volkov 2021)',
    },
    severity: 'high',
    category: 'catalog_citation',
    statusNote: {
      en: 'Resolved in current release: biochar DOI corrected to Huggins et al. (2014, 10.1016/j.biortech.2014.01.058); Roche 2010 corrected to J. Appl. Electrochem. (10.1007/s10800-009-9957-4); CMI-7000 k_O2 corrected to 0.94×10⁻⁶ m/s (measured, Kim 2007 Table 1); shewanella_oneidensis_mr4 corrected to Shewanella sp. MR-4 citing Dollhopf et al. (2000); pani-cnt-sponge updated to Small 2023 (10.1002/smll.202304754); Volkov 2021 Na⁺ impedance locator (1.1 S/m at 98% RH) recorded. pedot-pss (10.1039/C7RA12005B) remains honestly flagged as unverified in primary RSC indexing.',
      pl: 'Naprawione w bieżącym wydaniu: poprawiono DOI biochar na Huggins i in. (2014, 10.1016/j.biortech.2014.01.058); czasopismo Roche 2010 na J. Appl. Electrochem.; k_O2 CMI-7000 na 0,94×10⁻⁶ m/s (zmierzone, Kim 2007 Tabela 1); shewanella_oneidensis_mr4 na Shewanella sp. MR-4 (Dollhopf i in. 2000); pani-cnt-sponge na Small 2023 (10.1002/smll.202304754); dodano lokalizację Volkov 2021 (1,1 S/m przy 98% RH). pedot-pss pozostaje jawnie oznaczony jako niezweryfikowany w indeksie RSC.',
    },
    affectedAnchors: ['sec-catalogs', 'sec-glossary-bibliography', 'eq-separator'],
    fileLocators: ['src/data/catalogs/materials.ts', 'src/data/catalogs/microbes.ts'],
  },
  {
    issueNumber: 57,
    resolutionState: 'resolved',
    title: {
      en: 'Solver/catalog metadata, override provenance, benchmark fixed thickness & L2 anode 4-term overpotential decomposition',
      pl: 'Metadane solvera/katalogu, status nadpisań, stała grubość w benchmarkach i 4-składnikowy rozkład nadpotencjału anody L2',
    },
    severity: 'high',
    category: 'metadata_solver',
    statusNote: {
      en: 'Resolved in current release: removed stale "symmetric L1 BV" notes from anode records; resolveAnodePorousProperties preserves override provenance statuses; LOGAN_28ML_BASE_PATCH fixed-thickness benchmark coercion removed (0.35 mm cloth, 0.19 mm paper); dead microbe.ceBonus deprecated (contextOnly) and CATHODE_LAYER_TREATMENTS notes updated; CircuitOutputs & LossBreakdown expose exact 4-term L2 anode overpotential decomposition.',
      pl: 'Naprawione w bieżącym wydaniu: usunięto nieaktualne notatki „symmetric L1 BV”; resolveAnodePorousProperties zachowuje status pochodzenia nadpisań; usunięto konflikt grubości w LOGAN_28ML_BASE_PATCH (0,35 mm tkanina, 0,19 mm papier); oznaczono microbe.ceBonus jako przestarzałe i zaktualizowano notatki CATHODE_LAYER_TREATMENTS; CircuitOutputs i LossBreakdown udostępniają dokładny 4-składnikowy rozkład nadpotencjału anody L2.',
    },
    affectedAnchors: ['eq-butler-volmer', 'eq-l2-fvm', 'out-potentials-losses', 'out-l2-anode-overpotential-decomp', 'out-l2-spatial-profile', 'param-anode-thickness-m'],
    fileLocators: ['src/data/catalogs/materials.ts', 'src/simulation/l2PorousAnode.ts', 'src/simulation/engine.ts', 'src/data/benchmarks/publishedBenchmarks.ts'],
  },
  {
    issueNumber: 50,
    resolutionState: 'resolved',
    title: {
      en: 'Custom anode canonical basis allowlist, thickness fallback contract, metadata validation, archival & CSV/JSON fidelity (#45)',
      pl: 'Kontrakt baz fizycznych, grubości bazowej, walidacji metadanych, archiwizacji i importu CSV/JSON własnych anod (#45)',
    },
    severity: 'medium',
    category: 'metadata_solver',
    statusNote: {
      en: 'Resolved in current release: enforced CANONICAL_CUSTOM_ANODE_ALLOWED_BASES (rejecting incompatible BET_N2/ECSA bases on kinetic quantities), validated fallback thickness against adjustableThicknessRangeM, hardened metadata typing, duplicate revision-number rejection, archive export/import, and CSV/editor provenance preservation.',
      pl: 'Naprawione w bieżącym wydaniu: wymuszono CANONICAL_CUSTOM_ANODE_ALLOWED_BASES (odrzucając niezgodne bazy BET_N2/ECSA), zwalidowano zgodność odziedziczonej grubości z adjustableThicknessRangeM, wzmocniono walidację typów metadanych, odrzucanie duplikatów numerów rewizji, eksport flagi archiwizacji oraz zachowanie pochodzenia w CSV i edytorze.',
    },
    affectedAnchors: ['sec-catalogs', 'param-custom-anode-revision', 'vis-workers-exports'],
    fileLocators: ['src/data/catalogs/customMaterials.ts', 'src/data/catalogs/materials.ts'],
  },
  {
    issueNumber: 51,
    resolutionState: 'resolved',
    title: {
      en: 'Assembled 3D STL/OBJ CAD export geometry freeze before async exporter import',
      pl: 'Zamrożenie geometrii przy asynchronicznym eksporcie 3D STL/OBJ',
    },
    severity: 'medium',
    category: 'visual_export',
    statusNote: {
      en: 'Resolved in current release: STL and OBJ exporters freeze assembled and exploded/cutaway geometry snapshots synchronously prior to dynamic exporter import, with explicit error handling and resource disposal.',
      pl: 'Naprawione w bieżącym wydaniu: eksportery STL i OBJ zamrażają migawkę geometrii synchronicznie przed asynchronicznym importem eksportera, z jawną obsługą błędów i zwalnianiem zasobów.',
    },
    affectedAnchors: ['vis-workers-exports'],
    fileLocators: ['src/scene/exporters.ts', 'src/scene/StudioScene.tsx'],
  },
  {
    issueNumber: 52,
    resolutionState: 'resolved',
    title: {
      en: 'Calibration immutable baseConfig dispatch & identity-mismatch UI settling',
      pl: 'Przekazywanie niezmiennego baseConfig i rozstrzyganie niezgodności tożsamości kalibracji w UI',
    },
    severity: 'medium',
    category: 'metadata_solver',
    statusNote: {
      en: 'Resolved in current release: calibration worker receives frozen snapshot.baseConfig (immune to concurrent live edits) and settles mismatched, missing-identity, or cancelled replies cleanly without stuck UI state.',
      pl: 'Naprawione w bieżącym wydaniu: worker kalibracji otrzymuje zamrożone snapshot.baseConfig (odporne na bieżące zmiany w UI) i czysto rozstrzyga niezgodne lub anulowane odpowiedzi.',
    },
    affectedAnchors: ['eq-calibration-wls', 'vis-workers-exports'],
    fileLocators: ['src/features/research/ValidationCalibrationTab.tsx', 'src/features/research/validationSession.ts'],
  },
  {
    issueNumber: 53,
    resolutionState: 'resolved',
    title: {
      en: 'Macro 3D scale bar explicit nominal/clamped disclosure when chamber framing is clamped',
      pl: 'Jawne oznaczenie nominalnej/przyciętej makro-skali 3D przy kadrowaniu komory',
    },
    severity: 'medium',
    category: 'visual_export',
    statusNote: {
      en: 'Resolved in current release: sharedHardware.tsx reports active geometry clamp status to DimensionScale3D so macro scale bar explicitly discloses nominal/clamped framing in EN and PL while solver uses true physical SI dimensions.',
      pl: 'Naprawione w bieżącym wydaniu: sharedHardware.tsx przekazuje stan przycięcia do DimensionScale3D, dzięki czemu makro-skala jawnie rozróżnia tryb fizyczny i nominalny/przycięty w EN i PL, przy zachowaniu dokładnych wymiarów SI w solverze.',
    },
    affectedAnchors: ['vis-3d-chamber-clamp', 'param-geometry-areas-spacing'],
    fileLocators: ['src/scene/reactors/sharedHardware.tsx', 'src/scene/overlays/DimensionScale3D.tsx'],
  },
  {
    issueNumber: 54,
    resolutionState: 'resolved',
    title: {
      en: 'Band 2 duration shortening policy & staged worker recovery manifest restoration',
      pl: 'Polityka skracania czasu trwania Pasma 2 i etapowe odtwarzanie manifestu po restarcie workera',
    },
    severity: 'medium',
    category: 'metadata_solver',
    statusNote: {
      en: 'Resolved in current release: shortening Band 2 duration obeys explicit intervention-truncation policy emitting valid manifests, and worker recovery awaits manifest load ACK before seeking.',
      pl: 'Naprawione w bieżącym wydaniu: skracanie czasu trwania Pasma 2 stosuje jawną politykę dla interwencji generującą poprawne manifesty, a odzyskiwanie workera czeka na potwierdzenie wczytania manifestu przed przewinięciem.',
    },
    affectedAnchors: ['state-dynamic-vars', 'vis-workers-exports'],
    fileLocators: ['src/features/experiment/DynamicExperimentSection.tsx', 'src/worker/simulation.worker.ts'],
  },
  {
    issueNumber: 48,
    resolutionState: 'resolved',
    title: {
      en: 'Production exact-SHA deployment & rollback script hardening (repo scripts fixed; host wrapper install maintainer-scoped)',
      pl: 'Utwardzenie skryptów wdrożenia i cofania exact-SHA (skrypty repo naprawione; instalacja wrapperów na hoście wymaga uprawnień maintainer)',
    },
    severity: 'high',
    category: 'deployment_safety',
    statusNote: {
      en: 'Repository scripts (scripts/mfc-lab-deploy.mjs, scripts/mfc-lab-rollback.mjs, scripts/smoke-static.mjs) hardened against malformed release-info.json, post-swap rollback masking, incomplete rollback targets, and dirty build worktrees, plus /docs/ 301/200/CSP verification. Installing root-owned /usr/local/bin wrappers remains a maintainer-only step.',
      pl: 'Skrypty w repozytorium (scripts/mfc-lab-deploy.mjs, scripts/mfc-lab-rollback.mjs, scripts/smoke-static.mjs) utwardzono przed błędnym release-info.json, maskowaniem błędów cofania, niekompletnymi wydaniami i weryfikacją /docs/. Instalacja wrapperów root w /usr/local/bin pozostaje krokiem opiekuna serwera.',
    },
    affectedAnchors: ['sec-overview'],
    fileLocators: ['scripts/mfc-lab-deploy.mjs', 'scripts/mfc-lab-rollback.mjs'],
  },
];

export const DOC_VALIDATION_PROTOCOLS: readonly DocValidationProtocol[] = [
  {
    id: 'val-polarization-halfcell',
    title: {
      en: 'Protocol 1 · Pointwise Polarization Curves with Reference Electrode & Independent Replicates',
      pl: 'Protokół 1 · Punktowe krzywe polaryzacji z elektrodą odniesienia i niezależnymi replikatami',
    },
    objective: {
      en: 'Separately calibrate and validate anode vs cathode kinetics and ohmic resistance on a real single-chamber Air-Cathode MFC (resolving #43 and #44 baseline overprediction).',
      pl: 'Niezależnie skalibrować i zwalidować kinetykę anody, katody oraz opór omowy na realnym jednokomorowym MFC z katodą powietrzną (rozwiązanie #43 i zawyżenia bazowego #44).',
    },
    controlledVariables: {
      en: 'Exact chamber volume V [mL], projected A_a & A_c [cm²], electrode spacing d [cm], electrolyte conductivity σ [mS/cm] measured at operating T [°C], bulk pH_a, acetate/PBS concentration [g COD/L], catalyst loading [mg/cm²], GDL layer count, and equilibration time per R_ext step (≥ 20–30 min).',
      pl: 'Dokładna objętość V [mL], powierzchnie rzutowane A_a i A_c [cm²], rozstaw d [cm], przewodność σ [mS/cm] zmierzona w temperaturze pracy T [°C], pH_a, stężenie octanu/PBS [g ChZT/L], obciążenie katalizatora [mg/cm²], liczba warstw GDL i czas stabilizacji na każdym kroku R_ext (≥ 20–30 min).',
    },
    observablesAndUnits: {
      en: 'Cell voltage V_cell [mV], current density j_a [A/m²], anode potential E_an [mV vs Ag/AgCl sat. KCl], cathode potential E_cat [mV vs Ag/AgCl], EIS high-frequency ohmic resistance R_hf [Ω], across ≥ 3 biological replicates and ≥ 2 held-out operating conditions (e.g. different conductivity or catalyst loading).',
      pl: 'Napięcie ogniwa V_cell [mV], gęstość prądu j_a [A/m²], potencjał anody E_an [mV vs Ag/AgCl nas. KCl], potencjał katody E_cat [mV vs Ag/AgCl], rezystancja wysokoczęstotliwościowa EIS R_hf [Ω] dla ≥ 3 replikatów biologicznych i ≥ 2 niezależnych warunków walidacyjnych.',
    },
    acceptanceCriteria: {
      en: 'Held-out RMSE ≤ 15% of peak power density and ≤ 35 mV on half-cell potentials without refitting; R_ohmic within ±15% of EIS R_hf; Fisher κ_F < 10³ on fitted subset.',
      pl: 'Błąd RMSE na zbiorze walidacyjnym ≤ 15% mocy szczytowej i ≤ 35 mV na potencjałach półogniw bez ponownego dopasowania; R_ohmic w granicach ±15% od EIS R_hf; wskaźnik Fishera κ_F < 10³.',
    },
    missingEvidence: {
      en: 'Currently zero external raw pointwise polarization CSVs with half-cell reference potentials and independent held-out conditions exist in the repository.',
      pl: 'W repozytorium brak obecnie jakichkolwiek zewnętrznych surowych danych punktowych CSV z potencjałami półogniw i wydzielonymi warunkami walidacyjnymi.',
    },
    relatedIssues: [43, 44],
  },
  {
    id: 'val-longitudinal-cod-ce',
    title: {
      en: 'Protocol 2 · Longitudinal Startup, Batch COD Depletion & Cycle-Integrated CE Verification',
      pl: 'Protokół 2 · Długoczasowy rozruch, wyczerpywanie ChZT i weryfikacja skumulowanego CE',
    },
    objective: {
      en: 'Test Band 2 4-state biofilm ODEs and 3-pathway COD closure against real fed-batch and continuous trajectories.',
      pl: 'Zweryfikować 4-stanowe równania biofilmu i 3-ścieżkowy bilans ChZT Pasma 2 na realnych trajektoriach okresowych i ciągłych.',
    },
    controlledVariables: {
      en: 'Inoculum source/density, fixed R_ext, influent/initial COD (soluble & biodegradable), HRT or batch cycle duration, temperature, and abiotic control cell (for pure O₂-crossover verification).',
      pl: 'Źródło i gęstość inokulum, stałe R_ext, początkowe/dopływowe ChZT (rozpuszczalne i biodegradowalne), HRT lub długość cyklu, temperatura oraz kontrolne ogniwo abiotyczne (weryfikacja samej dyfuzji O₂).',
    },
    observablesAndUnits: {
      en: 'Time-series V(t) [mV], I(t) [mA], soluble COD(t) [mg/L], cycle-integrated CE [%], attached biofilm protein/COD mass or OCT thickness δ_b [µm], and bulk pH(t) drift.',
      pl: 'Szeregi czasowe V(t) [mV], I(t) [mA], rozpuszczalne ChZT(t) [mg/L], skumulowane CE cyklu [%], masa/grubość biofilmu δ_b [µm] (np. OCT) oraz dryf pH(t).',
    },
    acceptanceCriteria: {
      en: 'Predicted COD removal trajectory within ±20%, cycle-integrated CE within ±10 percentage points, and abiotic control O₂ mass-transfer k_O2 within ±20% of measured DO rise.',
      pl: 'Przewidywana krzywa usuwania ChZT w granicach ±20%, skumulowane CE w granicach ±10 pkt proc., a współczynnik k_O2 w kontroli abiotycznej w granicach ±20% pomiaru.',
    },
    missingEvidence: {
      en: 'No external longitudinal COD + current + biofilm thickness datasets have been ingested or validated.',
      pl: 'Nie włączono ani nie zwalidowano dotąd żadnego zewnętrznego zbioru długoczasowego ChZT + prąd + grubość biofilmu.',
    },
    relatedIssues: [43, 44],
  },
  {
    id: 'val-gdl-flooding',
    title: {
      en: 'Protocol 3 · GDL PTFE Diffusion-Layer Series (0–6 DL) Flooding & O₂ Crossover Audit',
      pl: 'Protokół 3 · Seria warstw dyfuzyjnych PTFE (0–6 DL): zalewanie GDL i przenikanie O₂',
    },
    objective: {
      en: 'Falsify/repair the current 0 DL > 4 DL power sign inversion (#44) by measuring coupled water weeping, O₂ crossover, and cathode overpotential.',
      pl: 'Naprawić obecne odwrócenie znaku mocy 0 DL > 4 DL (#44) poprzez sprzężony pomiar przeciekania wody, dyfuzji O₂ i nadpotencjału katody.',
    },
    controlledVariables: {
      en: 'Identical catalyst loading (0.5 mg Pt/cm²), hydrostatic head [cm H₂O], and PTFE diffusion layer count (0, 1, 2, 4, 6 DL).',
      pl: 'Identyczne obciążenie katalizatora (0,5 mg Pt/cm²), ciśnienie hydrostatyczne [cm H₂O] oraz liczba warstw PTFE (0, 1, 2, 4, 6 DL).',
    },
    observablesAndUnits: {
      en: 'Abiotic k_O2 [m/s], water leakage flux [mL/(m²·h)], cathode polarization E_cat(j_c) [mV vs Ag/AgCl], peak power density [mW/m²], and cycle CE [%].',
      pl: 'Abiotyczne k_O2 [m/s], strumień przecieku wody [mL/(m²·h)], polaryzacja katody E_cat(j_c) [mV vs Ag/AgCl], moc szczytowa [mW/m²] oraz CE cyklu [%].',
    },
    acceptanceCriteria: {
      en: 'Updated physics reproduces non-monotonic optimum near 4 DL (4 DL > 0 DL and 4 DL > 6 DL) plus rising CE with PTFE layer count.',
      pl: 'Zaktualizowany model odtwarza niemonotoniczne optimum w okolicach 4 DL (4 DL > 0 DL oraz 4 DL > 6 DL) oraz wzrost CE wraz z liczbą warstw PTFE.',
    },
    missingEvidence: {
      en: 'Hydrostatic weeping and catalyst-layer water saturation s_liq(hydrostatic head, PTFE) data are absent from the model.',
      pl: 'W modelu brak danych i równań łączących ciśnienie hydrostatyczne i liczbę warstw PTFE z nasyceniem s_liq i przeciekaniem.',
    },
    relatedIssues: [44],
  },
  {
    id: 'val-separator-ph-split',
    title: {
      en: 'Protocol 4 · Separator Comparison & Transmembrane pH-Splitting Verification',
      pl: 'Protokół 4 · Porównanie separatorów i weryfikacja rozszczepienia pH na membranie',
    },
    objective: {
      en: 'Quantify cation-transport pH splitting vs pure ionic ohmic drop across Nafion 115/117/1110, Ultrex CMI-7000, terracotta ceramic, and membraneless configurations (#26, #56).',
      pl: 'Rozdzielić efekt rozszczepienia pH wywołanego transportem kationów od czystego oporu omowego dla Nafionu 115/117/1110, CMI-7000, ceramiki i układu bez membrany (#26, #56).',
    },
    controlledVariables: {
      en: 'Buffer molarity (10–200 mM PBS), separator hydration basis, thickness, and constant current density j [A/m²].',
      pl: 'Stężenie buforu (10–200 mM PBS), stan uwodnienia separatora, grubość oraz stała gęstość prądu j [A/m²].',
    },
    observablesAndUnits: {
      en: 'Anolyte/catholyte ΔpH(t), EIS separator ASR [Ω·cm²], abiotic k_O2 [m/s] (verifying CMI-7000 0.94×10⁻⁶ m/s), and peak power ratio with vs without PEM.',
      pl: 'Różnica ΔpH(t) anolit/katolit, ASR separatora z EIS [Ω·cm²], abiotyczne k_O2 [m/s] (weryfikacja 0,94×10⁻⁶ m/s dla CMI-7000) oraz stosunek mocy z PEM i bez PEM.',
    },
    acceptanceCriteria: {
      en: 'Reproduces both higher CE and lower neutral-pH power with Nafion 117 vs membraneless in 50 mM PBS as observed by Liu & Logan (2004).',
      pl: 'Odtwarza jednocześnie wyższe CE i niższą moc w 50 mM PBS z Nafion 117 względem układu bez membrany, zgodnie z Liu i Logan (2004).',
    },
    missingEvidence: {
      en: 'Transmembrane cation/proton transport numbers and local boundary pH data are not yet modeled.',
      pl: 'Liczby przenoszenia kationów/protonów przez membranę i lokalne gradienty pH nie są jeszcze modelowane.',
    },
    relatedIssues: [26, 56],
  },
  {
    id: 'val-l2-porous-anode',
    title: {
      en: 'Protocol 5 · L2 1D Porous-Anode Thickness & Compression Series (Carbon Felt / Brush)',
      pl: 'Protokół 5 · Seria grubości i ściskania porowatej anody 1D L2 (filc węglowy / szczotka)',
    },
    objective: {
      en: 'Validate L2 internal mass/charge transport predictions (optimal thickness, Δφ_s, Δφ_l, anoxic depth) on carbon felt (3.2, 6.4, 12.7 mm) under controlled compression.',
      pl: 'Zwalidować przewidywania L2 dla transportu wewnętrznego (optymalna grubość, Δφ_s, Δφ_l, strefa beztlenowa) na filcu węglowym (3,2; 6,4; 12,7 mm) przy kontrolowanym ściskaniu.',
    },
    controlledVariables: {
      en: 'Measured uncompressed & compressed thickness L_a [mm], mercury/Archimedes porosity ε_a, 4-point-probe porous σ_eff [S/m], collector geometry, and matched cathode.',
      pl: 'Zmierzona grubość przed i po ściskaniu L_a [mm], porowatość ε_a, 4-punktowa przewodność porowata σ_eff [S/m], geometria kolektora i ta sama katoda.',
    },
    observablesAndUnits: {
      en: 'Anode polarization curves E_an(j_a) across thicknesses, EIS anode charge-transfer + distributed pore resistance, and biofilm depth profile (CLSM).',
      pl: 'Krzywe polaryzacji anody E_an(j_a) dla różnych grubości, impedancja EIS (przeniesienie ładunku + opór porowy) i profil głębokości biofilmu (CLSM).',
    },
    acceptanceCriteria: {
      en: 'Reproduces thickness scaling trend and separates distributed ohmic/diffusion drop from catalytic activation without unphysical tuning.',
      pl: 'Odtwarza trend zmian z grubością i rozdziela rozłożony opór omowo-dyfuzyjny od aktywacji katalitycznej bez niefizycznego strojenia.',
    },
    missingEvidence: {
      en: 'Measured paired (ε_a, τ_a, a_s, σ_eff) + half-cell polarization series across felt thicknesses are still needed (#43, #57).',
      pl: 'Wciąż brak sparowanych pomiarów (ε_a, τ_a, a_s, σ_eff) i półogniwowych krzywych polaryzacji dla serii grubości filcu (#43, #57).',
    },
    relatedIssues: [43, 57],
  },
];

export const DOC_GLOSSARY: readonly DocGlossaryTerm[] = [
  {
    id: 'gloss-cod',
    term: { en: 'COD (Chemical Oxygen Demand)', pl: 'ChZT (Chemiczne Zapotrzebowanie na Tlen)' },
    symbol: 'S [kg O₂-eq/m³]',
    definition: {
      en: 'Mass of O₂ required to chemically oxidize biodegradable organic substrate. 1 kg/m³ = 1000 mg/L; exact electron equivalence is 4F / 0.032 ≈ 1.206 × 10⁷ C per kg COD.',
      pl: 'Masa O₂ potrzebna do chemicznego utlenienia biodegradowalnego substratu organicznego. 1 kg/m³ = 1000 mg/L; ścisły równoważnik ładunkowy to 4F / 0,032 ≈ 1,206 × 10⁷ C na kg ChZT.',
    },
    relatedAnchors: ['const-molar-mass-o2', 'eq-biofilm-ode'],
  },
  {
    id: 'gloss-ce',
    term: { en: 'Coulombic Efficiency (CE_inst vs Cumulative CE)', pl: 'Wydajność kulombowska (CE_inst vs skumulowane CE)' },
    symbol: 'CE ∈ [0, 1]',
    definition: {
      en: 'Fraction of total oxidized COD electrons recovered as external electric current. MFC Lab enforces CE_inst + Y_inst ≤ 1 via 3-pathway COD closure and distinguishes Band 1 instantaneous CE from Band 2 time-integrated CE.',
      pl: 'Ułamek elektronów z całkowitego zużytego ChZT odzyskany jako prąd zewnętrzny. MFC Lab wymusza CE_inst + Y_inst ≤ 1 przez 3-ścieżkowy bilans ChZT i odróżnia chwilowe CE Pasma 1 od całkowanego w czasie CE Pasma 2.',
    },
    relatedAnchors: ['out-cod-o2-ce', 'eq-biofilm-ode'],
  },
  {
    id: 'gloss-eet',
    term: { en: 'Extracellular Electron Transfer (EET)', pl: 'Pozakomórkowy transfer elektronów (EET)' },
    definition: {
      en: 'Biological mechanism by which electrogenic microbes transfer respiratory electrons to a solid anode via outer-membrane cytochromes, conductive nanowires (nanodruty), or soluble redox mediators (flavins, phenazines).',
      pl: 'Biologiczny mechanizm przekazywania elektronów oddechowych przez mikroorganizmy elektrogenne na anodę stałą za pośrednictwem cytochromów błony zewnętrznej, przewodzących nanodrutów lub rozpuszczalnych mediatorów redoks (flawiny, fenazyny).',
    },
    relatedAnchors: ['sec-catalogs', 'eq-butler-volmer'],
  },
  {
    id: 'gloss-orr',
    term: { en: 'Oxygen Reduction Reaction (ORR)', pl: 'Katodowa reakcja redukcji tlenu (ORR)' },
    definition: {
      en: 'Cathode electrochemical reduction of O₂. MFC Lab models the 4e⁻ pathway (O₂ + 4H⁺ + 4e⁻ → 2H₂O) with n_rds = 1 asymmetric Butler–Volmer kinetics; 2e⁻ peroxide (H₂O₂) thermodynamics is an open limitation (#27).',
      pl: 'Katodowa reakcja elektrochemicznej redukcji tlenu. MFC Lab modeluje ścieżkę 4e⁻ (O₂ + 4H⁺ + 4e⁻ → 2H₂O) z niesymetryczną kinetyką Butlera–Volmera (n_rds = 1); ścieżka 2e⁻ do H₂O₂ jest otwartym ograniczeniem (#27).',
    },
    relatedAnchors: ['const-e0-orr', 'eq-butler-volmer', 'eq-gdl-transport'],
  },
  {
    id: 'gloss-gdl',
    term: { en: 'Gas Diffusion Layer (GDL)', pl: 'Warstwa dyfuzji gazu (GDL)' },
    definition: {
      en: 'Hydrophobic porous air-side backing (e.g. PTFE diffusion layers on carbon cloth) that lets O₂ gas diffuse to the catalyst layer while restricting liquid leakage and parasitic O₂ crossover.',
      pl: 'Hydrofobowa porowata warstwa od strony powietrza (np. warstwy PTFE na tkaninie węglowej) umożliwiająca dyfuzję gazowego O₂ do katalizatora przy ograniczaniu przecieku cieczy i pasożytniczego przenikania O₂.',
    },
    relatedAnchors: ['eq-gdl-transport', 'sec-catalogs'],
  },
  {
    id: 'gloss-bet-ecsa-proj',
    term: { en: 'Projected Area vs BET vs ECSA vs Bio-Accessible Area', pl: 'Powierzchnia rzutowana vs BET vs ECSA vs powierzchnia biologicznie dostępna' },
    definition: {
      en: 'Four strictly distinct physical quantities that MFC Lab never conflates: macroscopic projected footprint A_a/A_c [m²], N₂ gas adsorption BET [m²/g] (includes micropores unreachable by ~1 µm bacteria), electrochemically active ECSA, and biologically accessible surface multiplier.',
      pl: 'Cztery ściśle odrębne wielkości fizyczne, których MFC Lab nigdy nie miesza: makroskopowa powierzchnia rzutowana A_a/A_c [m²], powierzchnia adsorpcyjna N₂ BET [m²/g] (obejmująca mikropory niedostępne dla bakterii ~1 µm), powierzchnia elektrochemiczna ECSA oraz mnożnik dostępności biologicznej.',
    },
    relatedAnchors: ['param-geometry-areas-spacing', 'sec-catalogs'],
  },
  {
    id: 'gloss-she-agagcl',
    term: { en: 'SHE vs Ag/AgCl (sat. KCl) Potential Scale', pl: 'Skala potencjału SHE vs Ag/AgCl (nas. KCl)' },
    symbol: 'E_Ag/AgCl = E_SHE − 0.197 V (25 °C)',
    definition: {
      en: 'Standard Hydrogen Electrode (canonical internal scale) vs saturated-KCl silver/silver-chloride laboratory reference electrode (+0.197 V vs SHE at 25 °C, −0.66 mV/K).',
      pl: 'Standardowa elektroda wodorowa SHE (kanoniczna skala wewnętrzna) vs laboratoryjna elektroda odniesienia Ag/AgCl w nasyconym KCl (+0,197 V vs SHE w 25 °C, −0,66 mV/K).',
    },
    relatedAnchors: ['const-e-agagcl', 'eq-nernst'],
  },
  {
    id: 'gloss-tafel',
    term: { en: 'Tafel Slope (n_rds = 1)', pl: 'Nachylenie Tafela (n_rds = 1)' },
    symbol: 'b = ln(10)·R·T / (α·F)',
    definition: {
      en: 'Overpotential increase [mV] required per decade of current density in the activation-controlled kinetic regime (118.3 mV/dec at 25 °C for α = 0.5).',
      pl: 'Wzrost nadpotencjału [mV] wymagany na dekadę gęstości prądu w reżimie aktywacyjnym (118,3 mV/dek w 25 °C dla α = 0,5).',
    },
    relatedAnchors: ['eq-butler-volmer', 'eq-limiting-diagnosis'],
  },
  {
    id: 'gloss-asr',
    term: { en: 'Area-Specific Resistance (ASR)', pl: 'Powierzchniowa rezystancja właściwa (ASR)' },
    symbol: 'ASR [Ω·m²]',
    definition: {
      en: 'Ohmic resistance normalized by cross-sectional area (R = ASR / A). 1 Ω·cm² = 10⁻⁴ Ω·m². For porous electrolyte-filled terracotta ceramic separators, ASR(L, σ_eff(T)) = L·τ / (ε·σ_eff(T)).',
      pl: 'Rezystancja omowa odniesiona do pola przekroju (R = ASR / A). 1 Ω·cm² = 10⁻⁴ Ω·m². Dla porowatego separatora ceramicznego nasyconego elektrolitem ASR(L, σ_eff(T)) = L·τ / (ε·σ_eff(T)).',
    },
    relatedAnchors: ['eq-separator', 'eq-ohmic-breakdown'],
  },
  {
    id: 'gloss-internal-resistances',
    term: {
      en: 'Internal Resistance Definitions: R_Ω vs R_app vs R_diff vs R_opt',
      pl: 'Definicje rezystancji wewnętrznej: R_Ω vs R_app vs R_diff vs R_opt',
    },
    symbol: 'R_Ω, R_app, R_diff, R_opt [Ω]',
    definition: {
      en: 'Four strictly distinct quantities that coincide only in linear L0: ohmic resistance R_Ω (electrolyte + separator + electrodes + contacts), apparent secant resistance R_app = (E_rev − V)/I, local differential polarization slope R_diff = −dV/dI, and interior peak-power load R_opt (null when peakStatus is unresolved at a boundary).',
      pl: 'Cztery ściśle odrębne wielkości pokrywające się tylko w liniowym L0: opór omowy R_Ω (elektrolit + separator + elektrody + styki), pozorny opór sieczny R_app = (E_rev − V)/I, lokalne nachylenie polaryzacji R_diff = −dV/dI oraz wewnętrzne obciążenie mocy maksymalnej R_opt (null, gdy peakStatus jest nierozstrzygnięty na granicy).',
    },
    relatedAnchors: ['out-internal-resistance-definitions', 'eq-ohmic-breakdown', 'eq-limiting-diagnosis'],
  },
  {
    id: 'gloss-matrix-drop',
    term: { en: 'Solid-Matrix Electronic Drop (Δφ_s) & Pore Ionic Drop (Δφ_l)', pl: 'Spadek w matrycy Δφ_s oraz spadek jonowy w porach Δφ_l' },
    symbol: 'Δφ_s, Δφ_l [V]',
    definition: {
      en: 'L2 1D porous-anode internal potential drops across the solid conductive scaffold (Δφ_s) and pore-filling liquid electrolyte (Δφ_l). Strictly zero/unmodeled in L0 and L1.',
      pl: 'Wewnętrzne spadki potencjału w porowatej anodzie 1D L2: w przewodzącej matrycy stałej (Spadek w matrycy Δφ_s) oraz w elektrolicie wypełniającym pory (Δφ_l). Nieobliczane w L0 i L1.',
    },
    relatedAnchors: ['eq-l2-fvm', 'out-l2-spatial-profile'],
  },
  {
    id: 'gloss-reference-vs-steady',
    term: { en: 'Developed-Biofilm Reference State vs Computed Steady State', pl: 'Stan referencyjny rozwiniętego biofilmu vs obliczony stan ustalony' },
    definition: {
      en: 'Band 1 immediately evaluates a fixed developed biofilm (~65 µm, acclimation 100%) at the chosen configuration; it is NOT an integrated steady state. Band 2 integrates ODEs over 7–60 days and checks stabilization explicitly.',
      pl: 'Pasmo 1 natychmiast wylicza punkt pracy dla ustalonego rozwiniętego biofilmu (~65 µm, aklimatyzacja 100%); NIE jest to obliczony stan ustalony. Pasmo 2 całkuje ODE przez 7–60 dni i jawnie sprawdza stabilizację.',
    },
    relatedAnchors: ['sec-modes-topologies', 'eq-stabilization'],
  },
  {
    id: 'gloss-fvm-thomas',
    term: { en: 'Finite Volume Method (FVM) & 4×4 Block-Thomas Solver', pl: 'Metoda objętości skończonych (FVM) i blokowy algorytm Thomasa 4×4' },
    definition: {
      en: 'Conservative spatial discretization used in L2 (N = 40 control volumes) guaranteeing discrete flux continuity across cell faces; solved per Newton step in O(N) time by block-tridiagonal Gaussian elimination.',
      pl: 'Zachowawcza dyskretyzacja przestrzenna używana w L2 (N = 40 objętości kontrolnych) gwarantująca ciągłość strumieni na ściankach komórek; rozwiązywana w każdym kroku Newtona w czasie O(N) metodą blokowo-trójprzekątniową.',
    },
    relatedAnchors: ['eq-l2-fvm', 'out-l2-spatial-profile'],
  },
  {
    id: 'gloss-lhs-spearman',
    term: { en: 'Latin Hypercube Sampling (LHS) & Spearman ρ_S', pl: 'Próbkowanie hipersześcianu łacińskiego (LHS) i korelacja Spearmana ρ_S' },
    definition: {
      en: 'Stratified Monte Carlo sampling across sourced parameter uncertainty ranges combined with rank-order monotonic sensitivity ranking ρ_S ∈ [−1, +1].',
      pl: 'Warstwowe próbkowanie Monte Carlo w źródłowych przedziałach niepewności parametrów połączone z rangowym rankingiem wrażliwości monotonicznej ρ_S ∈ [−1; +1].',
    },
    relatedAnchors: ['eq-uncertainty-lhs'],
  },
  {
    id: 'gloss-fisher-kappa',
    term: { en: 'Fisher Condition Number (κ_F) & Identifiability', pl: 'Wskaźnik uwarunkowania macierzy Fishera (κ_F) i identyfikowalność' },
    definition: {
      en: 'Ratio λ_max / λ_min of the weighted Gauss–Newton sensitivity matrix JᵀWJ. Large κ_F indicates correlated/unidentifiable parameters whose individual estimates cannot be separated from the dataset.',
      pl: 'Stosunek λ_max / λ_min ważonej macierzy wrażliwości JᵀWJ. Duże κ_F oznacza współliniowość / brak identyfikowalności parametrów z danego zbioru pomiarów.',
    },
    relatedAnchors: ['eq-calibration-wls'],
  },
];

export const DOC_EXCLUDED_UI_ITEMS: readonly DocExcludedItem[] = [
  {
    id: 'excl-theme-css',
    name: { en: 'Visual theme palettes, shadows, border radii & CSS transitions', pl: 'Palety motywów Light/Dark, cienie, zaokrąglenia i animacje CSS' },
    rationale: { en: 'Pure presentation styling with zero impact on physics, units, or scientific outputs.', pl: 'Wyłącznie warstwa estetyczna bez żadnego wpływu na fizykę, jednostki ani wyniki.' },
  },
  {
    id: 'excl-camera-orbit',
    name: { en: '3D camera orbit damping, preset camera angles & auto-rotation easing', pl: 'Tłumienie orbity kamery 3D, presety kadru i płynność obrotu' },
    rationale: { en: 'Interactive viewport ergonomics; camera angle never alters simulation state.', pl: 'Ergonomia widoku 3D; kąt kamery nigdy nie modyfikuje stanu symulacji.' },
  },
  {
    id: 'excl-mobile-nav',
    name: { en: 'Mobile compact tabs, header menu open/close state & scroll positions', pl: 'Mobilne zakładki robocze, stan menu nagłówka i pozycje przewijania' },
    rationale: { en: 'Viewport layout state only; desktop and mobile consume identical worker snapshots.', pl: 'Wyłącznie stan układu widoku; wersja desktopowa i mobilna korzystają z identycznych migawek workera.' },
  },
  {
    id: 'excl-local-prefs',
    name: { en: 'User-local saved runs & private custom material profiles in localStorage', pl: 'Lokalne zapisane przebiegi użytkownika i prywatne profile materiałów w localStorage' },
    rationale: { en: 'Private local browser data — deliberately never uploaded or displayed on public documentation.', pl: 'Prywatne lokalne dane przeglądarki — celowo nigdy nie są wysyłane ani publikowane w dokumentacji.' },
  },
];

/**
 * Authoritative machine-verifiable coverage manifest (AGENTS.md §3).
 * Automated unit tests (`tests/unit/scientific-docs.test.ts`) verify that EVERY
 * built-in constant, thermodynamic couple, config key, research override, state/output/profile
 * domain, warning code, catalog entry, benchmark, scenario, and equation is covered here
 * and resolves to a real anchor and source file.
 */
export function buildDocCoverageManifest(): readonly DocCoverageRecord[] {
  const rawRecords: Array<Omit<DocCoverageRecord, 'coverageGranularity'>> = [];

  for (const key of Object.keys(PHYSICAL_CONSTANTS) as Array<keyof typeof PHYSICAL_CONSTANTS>) {
    const entry = ALL_DOC_QUANTITY_ENTRIES.find((e) => e.inventoryKey === `PHYSICAL_CONSTANTS.${key}`);
    rawRecords.push({
      inventoryId: `PHYSICAL_CONSTANTS.${key}`,
      domain: 'physical_constant',
      anchorId: entry?.id ?? 'sec-constants-thermo',
      sourceFile: 'src/simulation/constants.ts',
      provenance: entry?.provenance ?? 'assumed_illustrative',
      verification: entry?.verification ?? 'source_verified',
    });
  }

  rawRecords.push({
    inventoryId: 'L2_POROUS_AEROBIC_O2_SCAVENGING_MAX_MOL_PER_M2_S',
    domain: 'physical_constant',
    anchorId: 'const-l2-o2-scavenging',
    sourceFile: 'src/simulation/constants.ts',
    provenance: 'assumed_illustrative',
    verification: 'source_verified',
  });

  for (const sub of Object.keys(SUBSTRATE_THERMODYNAMICS)) {
    rawRecords.push({
      inventoryId: `SUBSTRATE_THERMODYNAMICS.${sub}`,
      domain: 'substrate_thermo',
      anchorId: `thermo-${sub}`,
      sourceFile: 'src/simulation/constants.ts',
      provenance: sub === 'wastewater' ? 'assumed_illustrative' : 'literature_range',
      verification: 'source_verified',
    });
  }
  rawRecords.push({
    inventoryId: 'INCOMPLETE_LACTATE_TO_ACETATE_THERMODYNAMICS',
    domain: 'substrate_thermo',
    anchorId: 'thermo-lactate_to_acetate_4e',
    sourceFile: 'src/simulation/constants.ts',
    provenance: 'literature_range',
    verification: 'source_verified',
  });

  // Every SimulationConfig key (including optional fields) explicitly mapped to its documented anchor
  const configKeyAnchors: Readonly<Record<string, string>> = {
    schemaVersion: 'param-topology-fidelity',
    topology: 'param-topology-fidelity',
    fidelity: 'param-topology-fidelity',
    seed: 'param-topology-fidelity',
    provenance: 'param-topology-fidelity',
    anodeMaterialId: 'param-materials-selection',
    customAnodeProfile: 'param-custom-anode-revision',
    cathodeMaterialId: 'param-materials-selection',
    customCathodeProfile: 'param-custom-cathode-revision',
    surfaceTreatmentId: 'param-surface-treatment',
    membraneMaterialId: 'param-materials-selection',
    customMembraneProfile: 'param-custom-membrane-revision',
    membraneThicknessM: 'param-membrane-thickness-m',
    microbeId: 'param-materials-selection',
    substrateType: 'param-substrate-type',
    cathodeAssemblyPresetId: 'param-materials-selection',
    catalystLoadingMgPerCm2: 'param-catalyst-loading',
    gdlId: 'param-materials-selection',
    airSideRelativeHumidity: 'param-catalyst-loading',
    airSideOxygenMoleFraction: 'param-catalyst-loading',
    researchOverrides: 'sec-parameters-controls',
    geometry: 'param-geometry-areas-spacing',
    externalResistanceOhm: 'param-external-resistance',
    anodeVolumeM3: 'param-geometry-areas-spacing',
    anodeAreaM2: 'param-geometry-areas-spacing',
    cathodeAreaM2: 'param-geometry-areas-spacing',
    electrodeAreaM2: 'param-geometry-areas-spacing',
    electrodeSpacingM: 'param-geometry-areas-spacing',
    anodeThicknessM: 'param-anode-thickness-m',
    anodeThicknessState: 'param-anode-thickness-m',
    anodeActiveFaces: 'param-anode-thickness-m',
    anodeCollectorGeometry: 'param-anode-thickness-m',
    gapConvention: 'param-anode-thickness-m',
    electrolyteConductivitySPerM: 'param-temperature-k',
    conductivityBasis: 'param-temperature-k',
    deriveInternalResistance: 'param-internal-resistance-l0',
    temperatureK: 'param-temperature-k',
    ph: 'param-ph',
    catholytePh: 'param-ph',
    flowRateM3PerS: 'param-substrate-type',
    initialCodKgPerM3: 'param-substrate-type',
    influentCodKgPerM3: 'param-substrate-type',
    initialBiomassKgPerM3: 'param-substrate-type',
    openCircuitVoltageV: 'param-internal-resistance-l0',
    internalResistanceOhm: 'param-internal-resistance-l0',
    maxUptakeRatePerS: 'param-bio-kinetics',
    halfSaturationCodKgPerM3: 'param-bio-kinetics',
    biomassYield: 'param-bio-kinetics',
    biomassDecayRatePerS: 'param-bio-kinetics',
    maxBiomassKgPerM3: 'param-bio-kinetics',
    effectiveCoulombicFraction: 'param-deprecated-v02',
    exchangeCurrentDensityApm2: 'param-deprecated-v02',
    limitingCurrentDensityApm2: 'param-deprecated-v02',
  };

  for (const [k, anchorId] of Object.entries(configKeyAnchors)) {
    rawRecords.push({
      inventoryId: `SimulationConfig.${k}`,
      domain: 'config_control',
      anchorId,
      sourceFile: 'src/simulation/types.ts',
      provenance: 'assumed_illustrative',
      verification: 'source_verified',
    });
  }

  const customAnodeRevisionKeys = [
    'schemaVersion',
    'profileId',
    'revisionId',
    'revisionNumber',
    'contentHash',
    'parentRevisionId',
    'createdAtUtc',
    'archived',
    'name',
    'sampleCode',
    'structureClass',
    'color',
    'isIllustrativeTemplate',
    'fallbackReferenceAnodeId',
    'solverParameters',
    'characterization',
  ] as const;
  for (const k of customAnodeRevisionKeys) {
    rawRecords.push({
      inventoryId: `CustomAnodeProfileRevision.${k}`,
      domain: 'custom_anode_revision_field',
      anchorId: 'param-custom-anode-revision',
      sourceFile: 'src/data/catalogs/customMaterials.ts',
      provenance: 'assumed_illustrative',
      verification: 'source_verified',
    });
  }

  for (const spec of Object.values(RESEARCH_OVERRIDE_SPECS)) {
    rawRecords.push({
      inventoryId: `RESEARCH_OVERRIDE_SPECS.${spec.canonicalPath}`,
      domain: 'research_override',
      anchorId: `override-${spec.canonicalPath.replace(/\./g, '-')}`,
      sourceFile: 'src/data/catalogs/provenance.ts',
      provenance: 'assumed_illustrative',
      verification: 'source_verified',
    });
  }

  const stateKeys = [
    'timeS', 'codKgPerM3', 'accumulatedAcetateCodKgPerM3', 'biomassKgPerM3', 'suspendedBiomassKgPerM3',
    'attachedActiveBiofilmKgPerM2', 'attachedInactiveBiofilmKgPerM2', 'acclimationFraction',
    'cumulativeCodInKg', 'cumulativeCodOutKg', 'cumulativeCodConsumedKg',
    'cumulativeCodElectrogenicKg', 'cumulativeCodFaradaicKg', 'cumulativeCodGrowthKg',
    'cumulativeCodAerobicKg', 'cumulativeCodNonEetKg', 'cumulativeChargeC', 'cumulativeEnergyJ',
  ] as const;
  for (const k of stateKeys) {
    rawRecords.push({
      inventoryId: `SimulationState.${k}`,
      domain: 'state_variable',
      anchorId: 'state-dynamic-vars',
      sourceFile: 'src/simulation/types.ts',
      provenance: 'calculated',
      verification: 'source_verified',
    });
  }

  const circuitOutputAnchors: Readonly<Record<string, string>> = {
    voltageV: 'out-electrical-power',
    currentA: 'out-electrical-power',
    powerW: 'out-electrical-power',
    currentDensityApm2: 'out-electrical-power',
    anodeCurrentDensityApm2: 'out-electrical-power',
    cathodeCurrentDensityApm2: 'out-electrical-power',
    powerDensityWpm2: 'out-electrical-power',
    cathodePowerDensityWpm2: 'out-electrical-power',
    volumetricPowerDensityWPerM3: 'out-electrical-power',
    codUptakeRateKgPerM3S: 'out-cod-o2-ce',
    electronSupplyBoundA: 'out-cod-o2-ce',
    activationLossV: 'out-potentials-losses',
    anodeActivationLossV: 'out-potentials-losses',
    anodeTotalOverpotentialV: 'out-l2-anode-overpotential-decomp',
    anodeBvActivationLossV: 'out-l2-anode-overpotential-decomp',
    anodePorousMatrixOhmicLossV: 'out-l2-anode-overpotential-decomp',
    anodePorousIonicLossV: 'out-l2-anode-overpotential-decomp',
    anodePoreConcentrationLossV: 'out-l2-anode-overpotential-decomp',
    cathodeActivationLossV: 'out-potentials-losses',
    ohmicLossV: 'out-potentials-losses',
    concentrationLossV: 'out-potentials-losses',
    cathodeOverpotentialV: 'out-potentials-losses',
    cathodeTafelSlopeMvPerDec: 'out-potentials-losses',
    cathodeLimitingCurrentDensityApm2: 'out-potentials-losses',
    oxygenOrrFluxMolPerS: 'out-cod-o2-ce',
    oxygenCrossoverFluxMolPerS: 'out-cod-o2-ce',
    aerobicCodSinkKgPerS: 'out-cod-o2-ce',
    anaerobicCodAvailableKgPerS: 'out-cod-o2-ce',
    codFluxElectrogenicKgPerS: 'out-cod-o2-ce',
    codFluxFaradaicKgPerS: 'out-cod-o2-ce',
    codFluxBiofilmGrowthKgPerS: 'out-cod-o2-ce',
    codFluxAerobicCrossoverKgPerS: 'out-cod-o2-ce',
    codFluxCompetingAnaerobicKgPerS: 'out-cod-o2-ce',
    codFluxAcetateAccumulationKgPerS: 'out-cod-o2-ce',
    substrateCompatibilityFactor: 'out-cod-o2-ce',
    oxygenInhibitionFactor: 'out-cod-o2-ce',
    anodeBulkO2MolPerM3: 'out-cod-o2-ce',
    instantaneousYieldFraction: 'out-cod-o2-ce',
    reversibleVoltageV: 'out-potentials-losses',
    anodeEquilibriumPotentialSheV: 'out-potentials-losses',
    cathodeEquilibriumPotentialSheV: 'out-potentials-losses',
    anodeOperatingPotentialSheV: 'out-potentials-losses',
    cathodeOperatingPotentialSheV: 'out-potentials-losses',
    referenceElectrodeAgAgClSheV: 'out-potentials-losses',
    effectiveElectrolyteConductivitySPerM: 'out-cod-o2-ce',
    biologicalPhActivityFactor: 'out-cod-o2-ce',
    biologicalTempActivityFactor: 'out-cod-o2-ce',
    effectiveInternalResistanceOhm: 'out-potentials-losses',
    ohmicResistanceOhm: 'out-internal-resistance-definitions',
    apparentInternalResistanceOhm: 'out-internal-resistance-definitions',
    differentialPolarizationResistanceOhm: 'out-internal-resistance-definitions',
    porousAnodeOhmicEquivalentOhm: 'out-internal-resistance-definitions',
    ohmicBreakdown: 'out-potentials-losses',
    lossBreakdown: 'out-potentials-losses',
    effectiveCeCeiling: 'out-cod-o2-ce',
    instantaneousCe: 'out-cod-o2-ce',
    l2Profile: 'out-l2-spatial-profile',
    solverStatus: 'out-cod-o2-ce',
  };
  for (const [k, anchorId] of Object.entries(circuitOutputAnchors)) {
    rawRecords.push({
      inventoryId: `CircuitOutputs.${k}`,
      domain: 'circuit_output',
      anchorId,
      sourceFile: 'src/simulation/types.ts',
      provenance: 'calculated',
      verification: 'source_verified',
    });
  }

  const derivedOhmicKeys = [
    'electrolyteOhm',
    'membraneOhm',
    'electrodesOhm',
    'contactsOhm',
    'totalOhmicOhm',
  ] as const;
  for (const k of derivedOhmicKeys) {
    rawRecords.push({
      inventoryId: `DerivedOhmicBreakdown.${k}`,
      domain: 'derived_ohmic_field',
      anchorId: 'out-potentials-losses',
      sourceFile: 'src/simulation/types.ts',
      provenance: 'calculated',
      verification: 'source_verified',
    });
  }

  const lossBreakdownAnchors: Readonly<Record<string, string>> = {
    reversibleVoltageV: 'out-potentials-losses',
    terminalVoltageV: 'out-potentials-losses',
    anodeActivationLossV: 'out-potentials-losses',
    anodeTotalOverpotentialV: 'out-l2-anode-overpotential-decomp',
    anodeBvActivationLossV: 'out-l2-anode-overpotential-decomp',
    anodePorousMatrixOhmicLossV: 'out-l2-anode-overpotential-decomp',
    anodePorousIonicLossV: 'out-l2-anode-overpotential-decomp',
    anodePoreConcentrationLossV: 'out-l2-anode-overpotential-decomp',
    cathodeActivationLossV: 'out-potentials-losses',
    ohmicLossV: 'out-potentials-losses',
    concentrationLossV: 'out-potentials-losses',
    voltageBalanceResidualV: 'out-potentials-losses',
  };
  for (const [k, anchorId] of Object.entries(lossBreakdownAnchors)) {
    rawRecords.push({
      inventoryId: `LossBreakdown.${k}`,
      domain: 'loss_breakdown_field',
      anchorId,
      sourceFile: 'src/simulation/types.ts',
      provenance: 'calculated',
      verification: 'source_verified',
    });
  }

  const snapshotKeys = [
    'snapshotKind', 'state', 'outputs', 'powerDensityMWPerM2', 'cathodePowerDensityMWPerM2',
    'volumetricPowerDensityWPerM3', 'anodeCurrentDensityApm2', 'cathodeCurrentDensityApm2',
    'cathodeTafelSlopeMvPerDec', 'cathodeLimitingCurrentDensityApm2', 'oxygenOrrFluxMolPerS',
    'oxygenCrossoverFluxMolPerS', 'cathodeOverpotentialV', 'anodeEquilibriumPotentialSheV',
    'cathodeEquilibriumPotentialSheV', 'anodeOperatingPotentialSheV', 'cathodeOperatingPotentialSheV',
    'referenceElectrodeAgAgClSheV', 'effectiveElectrolyteConductivitySPerM',
    'biologicalPhActivityFactor', 'biologicalTempActivityFactor', 'codRemovalFraction',
    'coulombicEfficiency', 'massBalanceResidualKg', 'voltageBalanceResidualV', 'biofilmCoverage',
    'biofilmThicknessM', 'biofilmThicknessUm', 'suspendedBiomassMgPerL',
    'attachedActiveBiofilmGPerM2', 'attachedInactiveBiofilmGPerM2', 'acclimationFraction',
    'substrateCompatibilityFactor', 'codFluxElectrogenicKgPerS', 'codFluxAerobicCrossoverKgPerS',
    'codFluxCompetingAnaerobicKgPerS', 'accumulatedAcetateCodKgPerM3', 'instantaneousYieldFraction', 'areaToVolumeRatioPerM',
    'anodeMaterialVolumeM3', 'anodeBulkVolumeM3', 'effectiveAnodeThicknessM',
    'anodeLiquidWorkingVolumeM3', 'effectiveSurfaceGapM', 'l2Profile',
    'warnings',
  ] as const;
  for (const k of snapshotKeys) {
    rawRecords.push({
      inventoryId: `SimulationSnapshot.${k}`,
      domain: 'snapshot_output',
      anchorId: 'out-snapshot-derived',
      sourceFile: 'src/simulation/types.ts',
      provenance: 'calculated',
      verification: 'source_verified',
    });
  }

  const polarizationAnalysisKeys = [
    'fixedLoadPoint',
    'peakPowerPoint',
    'optimalResistanceOhm',
    'peakStatus',
    'peakSearchBoundsOhm',
    'ohmicResistanceOhm',
    'apparentInternalResistanceOhm',
    'differentialPolarizationResistanceOhm',
    'fixedLoadPowerDensityMWpm2',
    'peakPowerDensityMWpm2',
    'loadMatchingFraction',
    'cathodeTafel',
  ] as const;
  for (const k of polarizationAnalysisKeys) {
    rawRecords.push({
      inventoryId: `PolarizationAnalysis.${k}`,
      domain: 'limiting_diagnosis_field',
      anchorId: 'out-internal-resistance-definitions',
      sourceFile: 'src/simulation/types.ts',
      provenance: 'calculated',
      verification: 'source_verified',
    });
  }

  const l2Keys = [
    'meshNodes', 'anodeThicknessM', 'xM', 'substrateKgPerM3', 'oxygenMolPerM3',
    'solidPotentialSheV', 'electrolytePotentialV', 'localFaradaicCurrentDensityApm3',
    'effectivePorePorosity', 'effectiveConductivitySPerM', 'effectiveSubstrateDiffusivityM2PerS',
    'solidOhmicDropV', 'poreIonicDropV', 'anoxicFraction', 'chargeBalanceResidualA',
    'massBalanceResidualKgPerS', 'converged', 'iterations', 'porousPropertyProvenance',
  ] as const;
  for (const k of l2Keys) {
    rawRecords.push({
      inventoryId: `L2SpatialProfile.${k}`,
      domain: 'l2_profile_field',
      anchorId: 'out-l2-spatial-profile',
      sourceFile: 'src/simulation/types.ts',
      provenance: 'calculated',
      verification: 'source_verified',
    });
  }

  const limitingDiagnosisKeys = [
    'fidelity',
    'solverStatus',
    'observedLossLedger',
    'bounds',
    'sensitivities',
    'primaryMechanism',
    'secondaryMechanism',
    'evidenceMetrics',
    'insensitivityFactors',
  ] as const;
  for (const k of limitingDiagnosisKeys) {
    rawRecords.push({
      inventoryId: `LimitingMechanismDiagnosis.${k}`,
      domain: 'limiting_diagnosis_field',
      anchorId: 'diag-limiting-regimes',
      sourceFile: 'src/simulation/types.ts',
      provenance: 'calculated',
      verification: 'source_verified',
    });
  }

  const stabilizationKeys = [
    'status',
    'windowHours',
    'stabilizedAtTimeS',
    'voltageDriftPct',
    'powerDriftPct',
    'biomassDriftPct',
    'codDriftPct',
    'maxRelativeDriftPct',
    'criteria',
  ] as const;
  for (const k of stabilizationKeys) {
    rawRecords.push({
      inventoryId: `StabilizationAssessment.${k}`,
      domain: 'stabilization_field',
      anchorId: 'state-dynamic-vars',
      sourceFile: 'src/simulation/types.ts',
      provenance: 'calculated',
      verification: 'source_verified',
    });
  }

  const limitingRegimes = [
    'open_circuit', 'bio_or_cod_supply_limited', 'cathode_o2_transport_limited',
    'external_load_dominated', 'ohmic_limited', 'cathode_orr_kinetic_limited',
    'anode_activation_or_biofilm_limited', 'anode_porous_transport_limited',
    'circuit_internal_resistance_limited',
  ] as const;
  for (const r of limitingRegimes) {
    rawRecords.push({
      inventoryId: `LimitingRegimeId.${r}`,
      domain: 'limiting_regime',
      anchorId: 'diag-limiting-regimes',
      sourceFile: 'src/simulation/types.ts',
      provenance: 'calculated',
      verification: 'source_verified',
    });
  }

  const warningCodes = [
    'temperature_out_of_organism_range', 'ph_out_of_organism_range', 'substrate_microbe_incompatible',
    'substrate_microbe_low_compatibility', 'glucose_fermentation_mediated_couple',
    'incomplete_lactate_to_acetate_4e',
    'tight_spacing_oxygen_crossover', 'sub_3mm_close_spacing_applicability',
    'large_or_asymmetric_electrode_1d_assumption', 'chamber_volume_geometry_mismatch',
    'catalyst_loading_out_of_range', 'gdl_flooding_risk',
    'supply_limited', 'transport_limited', 'no_feasible_solution', 'l2_solver_non_converged',
    'substrate_depleted_nernst_floor', 'back_plate_two_active_faces',
    'electrode_spacing_exceeds_chamber_depth', 'fixed_anode_thickness_reference_applied',
    'custom_anode_inherited_unknown_parameters',
  ] as const;
  for (const w of warningCodes) {
    rawRecords.push({
      inventoryId: `WarningCode.${w}`,
      domain: 'validation_warning',
      anchorId: 'diag-limiting-regimes',
      sourceFile: 'src/simulation/engine.ts',
      provenance: 'calculated',
      verification: 'source_verified',
    });
  }

  for (const a of ANODE_MATERIALS) {
    rawRecords.push({
      inventoryId: `ANODE_MATERIALS.${a.id}`,
      domain: 'anode_material',
      anchorId: `cat-anode-${a.id}`,
      sourceFile: 'src/data/catalogs/materials.ts',
      provenance: mapCatalogStatusToDocProvenance(a.exchangeCurrentDensityApm2.status),
      verification: a.id === 'pedot-pss' ? 'not_checked_inaccessible' : 'abstract_or_index_only',
    });
  }

  for (const c of CATHODE_MATERIALS) {
    rawRecords.push({
      inventoryId: `CATHODE_MATERIALS.${c.id}`,
      domain: 'cathode_material',
      anchorId: `cat-cathode-${c.id}`,
      sourceFile: 'src/data/catalogs/materials.ts',
      provenance: mapCatalogStatusToDocProvenance(c.exchangeCurrentDensityApm2.status),
      verification: 'abstract_or_index_only',
    });
  }

  for (const tr of ANODE_SURFACE_TREATMENTS) {
    rawRecords.push({
      inventoryId: `ANODE_SURFACE_TREATMENTS.${tr.id}`,
      domain: 'anode_treatment',
      anchorId: `cat-treatment-${tr.id}`,
      sourceFile: 'src/data/catalogs/materials.ts',
      provenance: 'assumed_illustrative',
      verification: 'abstract_or_index_only',
    });
  }

  for (const ctr of CATHODE_LAYER_TREATMENTS) {
    rawRecords.push({
      inventoryId: `CATHODE_LAYER_TREATMENTS.${ctr.id}`,
      domain: 'cathode_treatment',
      anchorId: `cat-cathode-treatment-${ctr.id}`,
      sourceFile: 'src/data/catalogs/materials.ts',
      provenance: 'assumed_illustrative',
      verification: 'source_verified',
    });
  }

  for (const g of GDL_CATALOG) {
    rawRecords.push({
      inventoryId: `GDL_CATALOG.${g.id}`,
      domain: 'gdl',
      anchorId: `cat-gdl-${g.id}`,
      sourceFile: 'src/data/catalogs/materials.ts',
      provenance: mapCatalogStatusToDocProvenance(g.porosity.status),
      verification: g.id === 'ptfe-0dl' ? 'known_implementation_defect' : 'abstract_or_index_only',
    });
  }

  for (const p of CATHODE_ASSEMBLY_PRESETS) {
    rawRecords.push({
      inventoryId: `CATHODE_ASSEMBLY_PRESETS.${p.id}`,
      domain: 'cathode_preset',
      anchorId: `cat-preset-${p.id}`,
      sourceFile: 'src/data/catalogs/materials.ts',
      provenance: 'assumed_illustrative',
      verification: 'abstract_or_index_only',
    });
  }

  for (const m of MEMBRANE_MATERIALS) {
    rawRecords.push({
      inventoryId: `MEMBRANE_MATERIALS.${m.id}`,
      domain: 'membrane',
      anchorId: `cat-membrane-${m.id}`,
      sourceFile: 'src/data/catalogs/materials.ts',
      provenance: mapCatalogStatusToDocProvenance(m.areaSpecificResistanceOhmM2.status),
      verification:
        m.id === 'ultrex-cmi7000' || m.id === 'nafion-117'
          ? 'source_verified'
          : 'abstract_or_index_only',
    });
  }

  for (const mic of MICROBE_CATALOG) {
    rawRecords.push({
      inventoryId: `MICROBE_CATALOG.${mic.id}`,
      domain: 'microbe',
      anchorId: `cat-microbe-${mic.id}`,
      sourceFile: 'src/data/catalogs/microbes.ts',
      provenance: mapCatalogStatusToDocProvenance(mic.activityMultiplier.status),
      verification: 'abstract_or_index_only',
    });
  }

  for (const cr of Object.values(CORPUS_RANGES)) {
    rawRecords.push({
      inventoryId: `CORPUS_RANGES.${cr.key}`,
      domain: 'corpus_range',
      anchorId: `cat-corpus-${cr.key}`,
      sourceFile: 'src/data/catalogs/corpusRanges.ts',
      provenance: cr.source === 'mess-parameters-corpus' ? 'literature_range' : 'assumed_illustrative',
      verification: cr.source === 'mess-parameters-corpus' ? 'abstract_or_index_only' : 'not_checked_inaccessible',
    });
  }

  for (const bm of PUBLISHED_LITERATURE_BENCHMARKS) {
    rawRecords.push({
      inventoryId: `PUBLISHED_LITERATURE_BENCHMARKS.${bm.id}`,
      domain: 'published_benchmark',
      anchorId: `bench-${bm.id}`,
      sourceFile: 'src/data/benchmarks/publishedBenchmarks.ts',
      provenance: 'measured',
      verification: bm.id === 'ahn2013_anode_thickness' ? 'abstract_or_index_only' : 'source_verified',
    });
  }

  for (const sc of EXPLORE_SCENARIOS) {
    rawRecords.push({
      inventoryId: `EXPLORE_SCENARIOS.${sc.id}`,
      domain: 'explore_scenario',
      anchorId: 'sec-modes-topologies',
      sourceFile: 'src/data/presets.ts',
      provenance: 'assumed_illustrative',
      verification: 'source_verified',
    });
  }

  for (const inoc of Object.keys(INOCULUM_STARTUP_PROFILES)) {
    rawRecords.push({
      inventoryId: `INOCULUM_STARTUP_PROFILES.${inoc}`,
      domain: 'inoculum_profile',
      anchorId: 'state-dynamic-vars',
      sourceFile: 'src/simulation/engine.ts',
      provenance: 'assumed_illustrative',
      verification: 'source_verified',
    });
  }

  for (const eq of DOC_EQUATIONS) {
    rawRecords.push({
      inventoryId: `EQUATION.${eq.id}`,
      domain: 'equation',
      anchorId: eq.id,
      sourceFile: eq.sourceLocator.file,
      provenance: eq.provenance,
      verification: eq.verification,
    });
  }

  rawRecords.push(
    {
      inventoryId: 'Visuals.3D_Schematic_vs_Solver',
      domain: 'visual_or_export',
      anchorId: 'vis-3d-chamber-clamp',
      sourceFile: 'src/scene/separatorSchematic.ts',
      provenance: 'assumed_illustrative',
      verification: 'source_verified',
    },
    {
      inventoryId: 'Workers_And_Export_Contracts',
      domain: 'visual_or_export',
      anchorId: 'vis-workers-exports',
      sourceFile: 'src/simulation/protocolManifest.ts',
      provenance: 'calculated',
      verification: 'source_verified',
    }
  );

  // Compute exact dedicated (1:1 anchor) vs grouped (shared bucket anchor) granularity honestly
  const anchorCounts = new Map<string, number>();
  for (const rec of rawRecords) {
    anchorCounts.set(rec.anchorId, (anchorCounts.get(rec.anchorId) ?? 0) + 1);
  }

  return rawRecords.map((rec) => ({
    ...rec,
    coverageGranularity:
      (anchorCounts.get(rec.anchorId) ?? 0) === 1 && !rec.anchorId.startsWith('sec-')
        ? 'dedicated'
        : 'grouped',
  }));
}

export const DOC_COVERAGE_MANIFEST: readonly DocCoverageRecord[] = buildDocCoverageManifest();
