/**
 * Open Electrode & Surface Treatment Catalog
 *
 * Source: Messai-io/MESS-Materials (data/electrode-catalog.snapshot.json)
 * Pinned Commit: 98c71d689105f2c869d1dd2cbaf95deed54646f9
 * License: CC BY 4.0 (Copyright (c) 2025 MESSAI Community)
 * Materials Project attribution: Jain et al. (2013), APL Materials 1(1), 011002
 * https://materialsproject.org
 *
 * Unit normalization applied during ingestion:
 * - exchangeCurrentDensity_A_per_cm2 -> exchangeCurrentDensityApm2 [A/m²] (× 1e4)
 * - electrodeAreaSpecificResistance_ohm_cm2 -> areaSpecificResistanceOhmM2 [Ω·m²] (× 1e-4)
 */

export interface ElectrodeMaterialEntry {
  readonly id: string;
  readonly name: string;
  readonly popularity: number;
  readonly conductivity: number;
  readonly specificSurfaceArea: number;
  readonly costPerSquareMeter: number;
  readonly embodiedCarbon: number;
  readonly recyclability: number;
  readonly color: string;
  readonly notes: string;
  readonly reference: string;
  readonly warnings: readonly string[];
  readonly exchangeCurrentDensityApm2: number;
  readonly transferCoefficientAlpha: number;
  readonly tafelSlopeMvPerDecade: number;
  readonly areaSpecificResistanceOhmM2: number;
  readonly peakPowerDensityMWPerM2: number | null;
}

export interface SurfaceTreatmentEntry {
  readonly id: string;
  readonly name: string;
  readonly scope: 'anode' | 'cathode' | 'both' | string;
  readonly effect: string;
  readonly surfaceAreaFactor: number;
  readonly conductivityFactor: number;
  readonly biocompatFactor: number;
  readonly costDelta: number;
  readonly reference: string;
}

export interface MembraneMaterialEntry {
  readonly id: string;
  readonly name: string;
  readonly namePl: string;
  /** Area-specific ionic resistance [Ω·m²] (illustrative / literature typical in neutral PBS/wastewater) */
  readonly areaSpecificResistanceOhmM2: number;
  /** Oxygen crossover factor [0..1] (higher = more O2 leakage reducing effective CE) */
  readonly oxygenCrossoverFactor: number;
  readonly costPerSquareMeter: number;
  readonly color: string;
  readonly reference: string;
}

export const ANODE_MATERIALS: readonly ElectrodeMaterialEntry[] = [
  {
    "id": "carbon-cloth",
    "name": "Carbon cloth",
    "popularity": 1,
    "conductivity": 50,
    "specificSurfaceArea": 2,
    "costPerSquareMeter": 50,
    "embodiedCarbon": 5,
    "recyclability": 4,
    "color": "#2a2520",
    "notes": "Woven carbon fibre fabric — workhorse anode. Flexible, easy to cut, accepts most surface treatments. Default starting point for new MES studies.",
    "reference": "Logan 2008 (Microbial Fuel Cells)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.0008,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 120,
    "areaSpecificResistanceOhmM2": 0.0005,
    "peakPowerDensityMWPerM2": 470
  },
  {
    "id": "graphite-brush",
    "name": "Graphite brush",
    "popularity": 2,
    "conductivity": 100,
    "specificSurfaceArea": 7,
    "costPerSquareMeter": 200,
    "embodiedCarbon": 8,
    "recyclability": 4,
    "color": "#2d2d2d",
    "notes": "Graphite fibres twisted around a Ti core. Maximises biofilm-accessible surface in a small footprint. Standard choice for high-power membraneless reactors.",
    "reference": "Logan et al., ES&T 2007 (10.1021/es062644y)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.0012,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 110,
    "areaSpecificResistanceOhmM2": 0.0004,
    "peakPowerDensityMWPerM2": 2400
  },
  {
    "id": "carbon-felt",
    "name": "Carbon felt",
    "popularity": 3,
    "conductivity": 30,
    "specificSurfaceArea": 0.5,
    "costPerSquareMeter": 30,
    "embodiedCarbon": 3,
    "recyclability": 5,
    "color": "#3a342e",
    "notes": "Non-woven carbon mat. Higher porosity than cloth, lower conductivity. Common in flow-through reactors where mass transfer matters.",
    "reference": "MESS-Materials (CC BY 4.0)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.0006,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 130,
    "areaSpecificResistanceOhmM2": 0.0008,
    "peakPowerDensityMWPerM2": 600
  },
  {
    "id": "gac",
    "name": "Granular activated carbon (GAC)",
    "popularity": 4,
    "conductivity": 5,
    "specificSurfaceArea": 1000,
    "costPerSquareMeter": 20,
    "embodiedCarbon": 3,
    "recyclability": 5,
    "color": "#1a1a1a",
    "notes": "Packed bed of carbon granules — extreme specific surface area. Ideal for upflow / fluidised-bed reactors.",
    "reference": "MESS-Materials (CC BY 4.0)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.0015,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 130,
    "areaSpecificResistanceOhmM2": 0.0012,
    "peakPowerDensityMWPerM2": null
  },
  {
    "id": "carbon-paper",
    "name": "Carbon paper (Toray)",
    "popularity": 5,
    "conductivity": 80,
    "specificSurfaceArea": 1,
    "costPerSquareMeter": 400,
    "embodiedCarbon": 10,
    "recyclability": 3,
    "color": "#2c2c2c",
    "notes": "Smooth carbon-fibre paper used in fuel-cell GDLs. Lower BET area than cloth but very repeatable for benchmarking.",
    "reference": "MESS-Materials (CC BY 4.0)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.0007,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 120,
    "areaSpecificResistanceOhmM2": 0.0004,
    "peakPowerDensityMWPerM2": null
  },
  {
    "id": "graphite-plate",
    "name": "Graphite plate",
    "popularity": 6,
    "conductivity": 200,
    "specificSurfaceArea": 0.05,
    "costPerSquareMeter": 80,
    "embodiedCarbon": 6,
    "recyclability": 5,
    "color": "#4a4a4a",
    "notes": "Flat graphite block. Lowest area, but excellent for impedance studies and reproducible electrochemistry.",
    "reference": "MESS-Materials (CC BY 4.0)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.0005,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 130,
    "areaSpecificResistanceOhmM2": 0.0002,
    "peakPowerDensityMWPerM2": null
  },
  {
    "id": "stainless-mesh",
    "name": "Stainless steel mesh",
    "popularity": 7,
    "conductivity": 1400,
    "specificSurfaceArea": 0.1,
    "costPerSquareMeter": 60,
    "embodiedCarbon": 15,
    "recyclability": 5,
    "color": "#9E9E9E",
    "notes": "High conductivity, low BET. Useful as a current collector or scaffold; usually coated with carbon-based active layer.",
    "reference": "MESS-Materials (CC BY 4.0)",
    "warnings": [
      "Avoid sulfide-rich anolytes — corrosion risk."
    ],
    "exchangeCurrentDensityApm2": 0.0004,
    "transferCoefficientAlpha": 0.4,
    "tafelSlopeMvPerDecade": 140,
    "areaSpecificResistanceOhmM2": 0.00005,
    "peakPowerDensityMWPerM2": null
  },
  {
    "id": "cnt-mat",
    "name": "Carbon-nanotube mat",
    "popularity": 8,
    "conductivity": 500,
    "specificSurfaceArea": 250,
    "costPerSquareMeter": 1200,
    "embodiedCarbon": 80,
    "recyclability": 2,
    "color": "#0a0a0a",
    "notes": "Vertically aligned or random CNT mats. High area + conductivity; best suited to small-volume reactors due to cost.",
    "reference": "MESS-Materials (CC BY 4.0)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.002,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 100,
    "areaSpecificResistanceOhmM2": 0.00015,
    "peakPowerDensityMWPerM2": null
  },
  {
    "id": "graphene-foam",
    "name": "Graphene foam",
    "popularity": 9,
    "conductivity": 700,
    "specificSurfaceArea": 850,
    "costPerSquareMeter": 3000,
    "embodiedCarbon": 120,
    "recyclability": 1,
    "color": "#141210",
    "notes": "3D porous graphene scaffold. Extreme conductivity + area; predominantly research-stage at lab scale.",
    "reference": "MESS-Materials (CC BY 4.0)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.0025,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 90,
    "areaSpecificResistanceOhmM2": 0.0001,
    "peakPowerDensityMWPerM2": null
  },
  {
    "id": "nickel-silicide-nanowire",
    "name": "NiSi nanowire on foam",
    "popularity": 10,
    "conductivity": 1200,
    "specificSurfaceArea": 600,
    "costPerSquareMeter": 2000,
    "embodiedCarbon": 90,
    "recyclability": 2,
    "color": "#7c7c80",
    "notes": "Vertically aligned nickel-silicide nanowires on Ni foam. Targets ultra-high current densities; basis of the nanowire MFC variant.",
    "reference": "MESS-Materials (CC BY 4.0)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.003,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 80,
    "areaSpecificResistanceOhmM2": 0.00005,
    "peakPowerDensityMWPerM2": null
  },
  {
    "id": "mxene-tic",
    "name": "Ti₃C₂Tₓ MXene",
    "popularity": 11,
    "conductivity": 6000,
    "specificSurfaceArea": 100,
    "costPerSquareMeter": 1500,
    "embodiedCarbon": 60,
    "recyclability": 2,
    "color": "#1c2840",
    "notes": "2D Ti₃C₂Tₓ MXene flakes. Metallic conductivity + hydrophilic surface terminations — strong adhesion for exoelectrogens. Oxidation-sensitive: store deoxygenated.",
    "reference": "Naguib et al., Adv Mater 2014 (10.1002/adma.201304138)",
    "warnings": [
      "Oxidises in O₂-rich water — keep anolyte deoxygenated for biofilm work."
    ],
    "exchangeCurrentDensityApm2": 0.002,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 100,
    "areaSpecificResistanceOhmM2": 0.00003,
    "peakPowerDensityMWPerM2": null
  },
  {
    "id": "biochar",
    "name": "Biochar",
    "popularity": 12,
    "conductivity": 2,
    "specificSurfaceArea": 350,
    "costPerSquareMeter": 8,
    "embodiedCarbon": -2,
    "recyclability": 4,
    "color": "#221a14",
    "notes": "Pyrolised biomass — carbon-negative anode option. Lower conductivity than synthetic carbons but cheap and locally producible; ideal for distributed wastewater applications.",
    "reference": "Huggins et al., Bioresour Technol 2014 (10.1016/j.biortech.2013.12.058)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.0004,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 140,
    "areaSpecificResistanceOhmM2": 0.0025,
    "peakPowerDensityMWPerM2": null
  },
  {
    "id": "pedot-pss",
    "name": "PEDOT:PSS",
    "popularity": 13,
    "conductivity": 200,
    "specificSurfaceArea": 3,
    "costPerSquareMeter": 250,
    "embodiedCarbon": 25,
    "recyclability": 2,
    "color": "#0a1a2e",
    "notes": "Conductive polymer (PEDOT:PSS) film coated on a carbon-cloth current collector. Soft, biocompatible, tunable redox window; lower BET than carbon scaffolds — pair with a porous substrate.",
    "reference": "Zhao et al., RSC Adv 2017 (10.1039/C7RA12005B)",
    "warnings": [
      "Hydrolysis above 60 °C — stay below for long-term stability."
    ],
    "exchangeCurrentDensityApm2": 0.001,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 100,
    "areaSpecificResistanceOhmM2": 0.0004,
    "peakPowerDensityMWPerM2": 178
  },
  {
    "id": "pani-cnt-sponge",
    "name": "PANI@CNT sponge",
    "popularity": 14,
    "conductivity": 800,
    "specificSurfaceArea": 320,
    "costPerSquareMeter": 900,
    "embodiedCarbon": 70,
    "recyclability": 2,
    "color": "#1c2030",
    "notes": "Polyaniline shell on a CNT-sponge core via pore-matching core-shell assembly. Highest reported MFC peak power in the carbon-composite class; rapid biofilm enrichment with Geobacter.",
    "reference": "PANI@CNT sponge (Geobacter), 7549 mW/m² — DOI pending",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.0035,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 90,
    "areaSpecificResistanceOhmM2": 0.00018,
    "peakPowerDensityMWPerM2": 7549
  },
  {
    "id": "pda-fe3o4-cf",
    "name": "PDA-Fe₃O₄ / carbon felt",
    "popularity": 15,
    "conductivity": 60,
    "specificSurfaceArea": 35,
    "costPerSquareMeter": 90,
    "embodiedCarbon": 12,
    "recyclability": 3,
    "color": "#1a1f24",
    "notes": "Polydopamine coating + Fe₃O₄ nanoparticles on carbon felt. PDA functional groups speed biofilm formation; magnetite reduces charge-transfer resistance. 316 % power gain over bare felt.",
    "reference": "Zhang et al., Chemosphere 2024 (10.1016/j.chemosphere.2024.141764)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.002,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 110,
    "areaSpecificResistanceOhmM2": 0.0004,
    "peakPowerDensityMWPerM2": 608
  },
  {
    "id": "durian-shell-ppy",
    "name": "Durian-shell PPy / carbon felt",
    "popularity": 16,
    "conductivity": 25,
    "specificSurfaceArea": 480,
    "costPerSquareMeter": 18,
    "embodiedCarbon": -1,
    "recyclability": 4,
    "color": "#3a2820",
    "notes": "Pyrolised durian-shell biomass with in-situ pyrrole polymerisation. Macroporous, nitrogen-rich, carbon-negative biomass route. 91 % COD removal alongside power generation.",
    "reference": "He et al., Bioresour Technol 2025 (10.1016/j.biortech.2025.132984)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.0016,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 105,
    "areaSpecificResistanceOhmM2": 0.0006,
    "peakPowerDensityMWPerM2": 520
  },
  {
    "id": "nickel-foam",
    "name": "Nickel foam",
    "popularity": 11,
    "conductivity": 1400,
    "specificSurfaceArea": 0.5,
    "costPerSquareMeter": 80,
    "embodiedCarbon": 20,
    "recyclability": 5,
    "color": "#9fa2a6",
    "notes": "Open-cell 3-D metal foam — high conductivity + geometric area, cheap current collector / scaffold; usually carbon- or catalyst-coated. Dual-use (also a common MEC cathode); most corpus use is MFC. Bare-metal BET is low.",
    "reference": "MESS corpus crossref: 721 papers (MFC-dominant)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.0003,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 140,
    "areaSpecificResistanceOhmM2": 0.00005,
    "peakPowerDensityMWPerM2": null
  },
  {
    "id": "iron-oxide",
    "name": "Iron oxide (Fe₃O₄) on carbon",
    "popularity": 12,
    "conductivity": 15,
    "specificSurfaceArea": 100,
    "costPerSquareMeter": 25,
    "embodiedCarbon": 5,
    "recyclability": 3,
    "color": "#5b3a2e",
    "notes": "Magnetite/maghemite nanoparticles decorating a carbon anode. Cheap, abundant; reported to enhance extracellular electron transfer. Semiconductor — effective conductivity depends on loading. Also used as a cathode ORR catalyst.",
    "reference": "MESS corpus crossref: 552 papers (MFC-dominant)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.0015,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 115,
    "areaSpecificResistanceOhmM2": 0.0003,
    "peakPowerDensityMWPerM2": null
  },
  {
    "id": "graphene-oxide",
    "name": "Reduced graphene oxide on carbon",
    "popularity": 13,
    "conductivity": 200,
    "specificSurfaceArea": 500,
    "costPerSquareMeter": 800,
    "embodiedCarbon": 90,
    "recyclability": 2,
    "color": "#2b2b2e",
    "notes": "rGO coating on a carbon anode — very high surface area for biofilm colonisation; conductivity depends on the degree of reduction (GO itself is insulating). Energy-intensive synthesis; predominantly lab-scale.",
    "reference": "MESS corpus crossref: 164 papers (MFC-dominant)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.002,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 95,
    "areaSpecificResistanceOhmM2": 0.00015,
    "peakPowerDensityMWPerM2": null
  }
] as const;

export const CATHODE_MATERIALS: readonly ElectrodeMaterialEntry[] = [
  {
    "id": "pt-c",
    "name": "Pt/C (0.5 mg/cm²)",
    "popularity": 1,
    "conductivity": 100,
    "specificSurfaceArea": 50,
    "costPerSquareMeter": 5000,
    "embodiedCarbon": 200,
    "recyclability": 1,
    "color": "#c8c8d0",
    "notes": "Platinum on carbon — gold standard ORR catalyst. Best for benchmarking max-power configurations; cost limits scale-up.",
    "reference": "Cheng et al., Electrochem Commun 2006",
    "warnings": [
      "Pt is poisoned by sulfide / chloride > 0.1 M."
    ],
    "exchangeCurrentDensityApm2": 0.005,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 90,
    "areaSpecificResistanceOhmM2": 0.0001,
    "peakPowerDensityMWPerM2": 1200
  },
  {
    "id": "mno2",
    "name": "MnO₂",
    "popularity": 2,
    "conductivity": 5,
    "specificSurfaceArea": 80,
    "costPerSquareMeter": 40,
    "embodiedCarbon": 4,
    "recyclability": 4,
    "color": "#4a2e0c",
    "notes": "Earth-abundant ORR catalyst. ~70 % of Pt activity at a fraction of the cost — the practical scale-up choice.",
    "reference": "Roche et al., Bioelectrochemistry 2010",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.0015,
    "transferCoefficientAlpha": 0.4,
    "tafelSlopeMvPerDecade": 110,
    "areaSpecificResistanceOhmM2": 0.0008,
    "peakPowerDensityMWPerM2": 850
  },
  {
    "id": "activated-carbon",
    "name": "Activated carbon",
    "popularity": 3,
    "conductivity": 5,
    "specificSurfaceArea": 1500,
    "costPerSquareMeter": 30,
    "embodiedCarbon": 3,
    "recyclability": 5,
    "color": "#262626",
    "notes": "Cheap, high-area, modest activity. Often blended with PTFE binder + carbon black. Common in long-duration treatment reactors.",
    "reference": "MESS-Materials (CC BY 4.0)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.0008,
    "transferCoefficientAlpha": 0.4,
    "tafelSlopeMvPerDecade": 130,
    "areaSpecificResistanceOhmM2": 0.0005,
    "peakPowerDensityMWPerM2": null
  },
  {
    "id": "fe-n-c",
    "name": "Fe-N-C",
    "popularity": 4,
    "conductivity": 20,
    "specificSurfaceArea": 600,
    "costPerSquareMeter": 200,
    "embodiedCarbon": 12,
    "recyclability": 3,
    "color": "#3a1a1a",
    "notes": "Iron / nitrogen-doped carbon. Approaches Pt activity in alkaline conditions; rapidly maturing literature base.",
    "reference": "MESS-Materials (CC BY 4.0)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.004,
    "transferCoefficientAlpha": 0.4,
    "tafelSlopeMvPerDecade": 95,
    "areaSpecificResistanceOhmM2": 0.0003,
    "peakPowerDensityMWPerM2": 1100
  },
  {
    "id": "cobalt-oxide",
    "name": "CoOx",
    "popularity": 5,
    "conductivity": 10,
    "specificSurfaceArea": 120,
    "costPerSquareMeter": 300,
    "embodiedCarbon": 80,
    "recyclability": 2,
    "color": "#0c1a2a",
    "notes": "Mixed cobalt oxide ORR catalyst. Higher current density than MnO₂ in neutral pH; cobalt sourcing concerns at scale.",
    "reference": "MESS-Materials (CC BY 4.0)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.002,
    "transferCoefficientAlpha": 0.4,
    "tafelSlopeMvPerDecade": 110,
    "areaSpecificResistanceOhmM2": 0.001,
    "peakPowerDensityMWPerM2": null
  },
  {
    "id": "biocathode",
    "name": "Biocathode (mixed culture)",
    "popularity": 6,
    "conductivity": 8,
    "specificSurfaceArea": 5,
    "costPerSquareMeter": 20,
    "embodiedCarbon": 2,
    "recyclability": 5,
    "color": "#243028",
    "notes": "Self-regenerating biological cathode — uses electrotrophic microbes in lieu of an abiotic catalyst. Sustainable but slow to start up.",
    "reference": "MESS-Materials (CC BY 4.0)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.0005,
    "transferCoefficientAlpha": 0.3,
    "tafelSlopeMvPerDecade": 150,
    "areaSpecificResistanceOhmM2": 0.0006,
    "peakPowerDensityMWPerM2": 400
  },
  {
    "id": "plain-carbon",
    "name": "Plain carbon (no catalyst)",
    "popularity": 7,
    "conductivity": 80,
    "specificSurfaceArea": 1,
    "costPerSquareMeter": 50,
    "embodiedCarbon": 4,
    "recyclability": 5,
    "color": "#2a2520",
    "notes": "Bare carbon-cloth cathode. Low activity but good baseline for catalyst-vs-no-catalyst comparison studies.",
    "reference": "MESS-Materials (CC BY 4.0)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.0003,
    "transferCoefficientAlpha": 0.4,
    "tafelSlopeMvPerDecade": 130,
    "areaSpecificResistanceOhmM2": 0.0002,
    "peakPowerDensityMWPerM2": null
  },
  {
    "id": "stainless-cathode",
    "name": "Stainless steel mesh",
    "popularity": 8,
    "conductivity": 1400,
    "specificSurfaceArea": 0.1,
    "costPerSquareMeter": 60,
    "embodiedCarbon": 15,
    "recyclability": 5,
    "color": "#9E9E9E",
    "notes": "High conductivity scaffold for HER reactors / MEC cathodes. Modest ORR activity on its own.",
    "reference": "MESS-Materials (CC BY 4.0)",
    "warnings": [
      "Limited ORR activity — pair with a catalyst layer for MFC use."
    ],
    "exchangeCurrentDensityApm2": 0.0002,
    "transferCoefficientAlpha": 0.4,
    "tafelSlopeMvPerDecade": 150,
    "areaSpecificResistanceOhmM2": 0.00005,
    "peakPowerDensityMWPerM2": null
  },
  {
    "id": "fepc-black-pearl",
    "name": "Iron phthalocyanine on Black Pearl",
    "popularity": 9,
    "conductivity": 30,
    "specificSurfaceArea": 700,
    "costPerSquareMeter": 220,
    "embodiedCarbon": 14,
    "recyclability": 3,
    "color": "#0c0a0a",
    "notes": "FePc supported on Black Pearl carbon black via pyrolysis-free deposition. Four-electron ORR pathway in neutral pH; sulfide-resistant (97 % activity retention after 16 days with sulfide). 92 % gain over plain activated carbon.",
    "reference": "Santoro et al., ChemSusChem 2017 (10.1002/cssc.201700851)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.0045,
    "transferCoefficientAlpha": 0.4,
    "tafelSlopeMvPerDecade": 92,
    "areaSpecificResistanceOhmM2": 0.0003,
    "peakPowerDensityMWPerM2": 970
  },
  {
    "id": "fe-mn-aapyr",
    "name": "Fe-Mn-AAPyr",
    "popularity": 10,
    "conductivity": 25,
    "specificSurfaceArea": 550,
    "costPerSquareMeter": 280,
    "embodiedCarbon": 16,
    "recyclability": 3,
    "color": "#2a1a14",
    "notes": "Bimetallic Fe-Mn ORR catalyst from aminoantipyrine precursor. Best-performing bimetallic non-PGM in the 2024 review; synergistic Fe + Mn active sites outperform monometallic counterparts.",
    "reference": "Kodali et al., J Power Sources 2017 (10.1016/j.jpowsour.2017.08.110)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.004,
    "transferCoefficientAlpha": 0.4,
    "tafelSlopeMvPerDecade": 95,
    "areaSpecificResistanceOhmM2": 0.00035,
    "peakPowerDensityMWPerM2": 890
  },
  {
    "id": "mn-n-sludge-carbon",
    "name": "Mn-N / sewage-sludge carbon",
    "popularity": 11,
    "conductivity": 12,
    "specificSurfaceArea": 900,
    "costPerSquareMeter": 12,
    "embodiedCarbon": -3,
    "recyclability": 4,
    "color": "#2a2018",
    "notes": "Pyrolysed sewage sludge carbon doped with Mn + N. Trash-to-treasure cathode — performance comparable to Pt/C at < 1 % the cost. Hierarchical porosity with strong ORR active sites.",
    "reference": "Huang et al., Water Sci Technol 2019 (10.2166/wst.2019.344)",
    "warnings": [],
    "exchangeCurrentDensityApm2": 0.0035,
    "transferCoefficientAlpha": 0.4,
    "tafelSlopeMvPerDecade": 100,
    "areaSpecificResistanceOhmM2": 0.0005,
    "peakPowerDensityMWPerM2": 1120
  },
  {
    "id": "copper-cathode",
    "name": "Copper",
    "popularity": 12,
    "conductivity": 2000,
    "specificSurfaceArea": 0.1,
    "costPerSquareMeter": 80,
    "embodiedCarbon": 20,
    "recyclability": 5,
    "color": "#b87333",
    "notes": "Solid copper cathode — highest metallic conductivity, low BET. Common in metal-recovery MES and as an abiotic cathode current collector. Cu²⁺ leaching is cytotoxic, so keep it off the biotic anode side.",
    "reference": "MESS corpus crossref: 390 papers (MFC-dominant)",
    "warnings": [
      "Cu ion leaching is toxic to biofilms — cathode / abiotic use only"
    ],
    "exchangeCurrentDensityApm2": 0.0005,
    "transferCoefficientAlpha": 0.5,
    "tafelSlopeMvPerDecade": 130,
    "areaSpecificResistanceOhmM2": 0.00003,
    "peakPowerDensityMWPerM2": null
  }
] as const;

export const SURFACE_TREATMENTS: readonly SurfaceTreatmentEntry[] = [
  {
    id: 'none',
    name: 'Untreated (as-received)',
    scope: 'both',
    effect: 'Baseline electrode surface without chemical or thermal pre-treatment.',
    surfaceAreaFactor: 1.0,
    conductivityFactor: 1.0,
    biocompatFactor: 1.0,
    costDelta: 0,
    reference: 'Baseline',
  },
  ...[
  {
    "id": "heat-450",
    "name": "Heat treatment (450 °C, air, 30 min)",
    "scope": "anode",
    "effect": "Burns off PTFE / sizing; opens pore structure.",
    "surfaceAreaFactor": 1.3,
    "conductivityFactor": 1,
    "biocompatFactor": 1.2,
    "costDelta": 0,
    "reference": "Wang et al., ES&T 2009"
  },
  {
    "id": "acid-hno3",
    "name": "Acid wash (HNO₃, 70 °C)",
    "scope": "anode",
    "effect": "Cleans surface, increases hydrophilicity + carboxyl groups.",
    "surfaceAreaFactor": 1.1,
    "conductivityFactor": 1,
    "biocompatFactor": 1.4,
    "costDelta": 0,
    "reference": "MESS-Materials (CC BY 4.0)"
  },
  {
    "id": "ammonia",
    "name": "Ammonia treatment (NH₃, 700 °C)",
    "scope": "anode",
    "effect": "Nitrogen-doping; improves bacterial adhesion + electron transfer.",
    "surfaceAreaFactor": 1,
    "conductivityFactor": 1.2,
    "biocompatFactor": 1.6,
    "costDelta": 1,
    "reference": "Cheng & Logan, Electrochem Commun 2007"
  },
  {
    "id": "pani",
    "name": "Polyaniline (PANI) coating",
    "scope": "anode",
    "effect": "Conductive polymer — boosts charge transfer at the bio-interface.",
    "surfaceAreaFactor": 1.05,
    "conductivityFactor": 1.4,
    "biocompatFactor": 1.3,
    "costDelta": 1,
    "reference": "MESS-Materials (CC BY 4.0)"
  },
  {
    "id": "cnt-coating",
    "name": "CNT surface coating",
    "scope": "anode",
    "effect": "Adds nanoscale roughness — large gain in BET area.",
    "surfaceAreaFactor": 2,
    "conductivityFactor": 1.3,
    "biocompatFactor": 1.2,
    "costDelta": 2,
    "reference": "MESS-Materials (CC BY 4.0)"
  },
  {
    "id": "plasma-o2",
    "name": "O₂ plasma",
    "scope": "anode",
    "effect": "Activates the surface, creates oxygen functional groups.",
    "surfaceAreaFactor": 1.1,
    "conductivityFactor": 1,
    "biocompatFactor": 1.3,
    "costDelta": 0,
    "reference": "MESS-Materials (CC BY 4.0)"
  },
  {
    "id": "ptfe-binder",
    "name": "PTFE binder (10 wt%)",
    "scope": "cathode",
    "effect": "Standard catalyst-layer binder for air-cathodes.",
    "surfaceAreaFactor": 0.95,
    "conductivityFactor": 0.9,
    "biocompatFactor": 0.85,
    "costDelta": 0,
    "reference": "MESS-Materials (CC BY 4.0)"
  },
  {
    "id": "nafion-binder",
    "name": "Nafion binder (10 wt%)",
    "scope": "cathode",
    "effect": "Higher proton conductivity; preferred for Pt-based cathodes.",
    "surfaceAreaFactor": 0.95,
    "conductivityFactor": 1,
    "biocompatFactor": 0.9,
    "costDelta": 1,
    "reference": "MESS-Materials (CC BY 4.0)"
  },
  {
    "id": "gdl",
    "name": "Gas-diffusion layer (GDL)",
    "scope": "cathode",
    "effect": "PTFE-impregnated carbon backing — required for air-cathodes.",
    "surfaceAreaFactor": 1,
    "conductivityFactor": 1,
    "biocompatFactor": 1,
    "costDelta": 1,
    "reference": "MESS-Materials (CC BY 4.0)"
  },
  {
    "id": "waterproofing",
    "name": "PTFE waterproofing (4 layers)",
    "scope": "cathode",
    "effect": "Prevents flooding while admitting O₂ — extends air-cathode life.",
    "surfaceAreaFactor": 0.9,
    "conductivityFactor": 1,
    "biocompatFactor": 0.7,
    "costDelta": 1,
    "reference": "Cheng et al., Electrochem Commun 2006"
  }
],
] as const;

export const MEMBRANE_MATERIALS: readonly MembraneMaterialEntry[] = [
  {
    id: 'nafion-117',
    name: 'Nafion 117 (PEM)',
    namePl: 'Nafion 117 (membrana PEM)',
    areaSpecificResistanceOhmM2: 0.0045, // 45 Ω·cm² typical in neutral wastewater/PBS
    oxygenCrossoverFactor: 0.08,
    costPerSquareMeter: 1400,
    color: '#c7d2fe',
    reference: 'Logan et al., ES&T 2006 (illustrative neutral-pH ASR)',
  },
  {
    id: 'ultrex-cmi7000',
    name: 'Ultrex CMI-7000 (CEM)',
    namePl: 'Ultrex CMI-7000 (kationowymienna)',
    areaSpecificResistanceOhmM2: 0.0065, // 65 Ω·cm²
    oxygenCrossoverFactor: 0.06,
    costPerSquareMeter: 80,
    color: '#cbd5e1',
    reference: 'Kim et al., ES&T 2007 (illustrative neutral-pH ASR)',
  },
  {
    id: 'ceramic-terracotta',
    name: 'Porous Ceramic Separator',
    namePl: 'Separator ceramiczny (terakota)',
    areaSpecificResistanceOhmM2: 0.0085, // 85 Ω·cm²
    oxygenCrossoverFactor: 0.14,
    costPerSquareMeter: 15,
    color: '#c27a56',
    reference: 'Behera et al., Bioresour Technol 2010 (illustrative)',
  },
  {
    id: 'membraneless',
    name: 'Membraneless (Open electrolyte)',
    namePl: 'Bezmembranowe (otwarty elektrolit)',
    areaSpecificResistanceOhmM2: 0.0,
    oxygenCrossoverFactor: 0.24,
    costPerSquareMeter: 0,
    color: '#93c5fd',
    reference: 'Liu & Logan, ES&T 2004 (air-cathode membraneless MFC)',
  },
] as const;

/**
 * Anode-compatible surface treatments (excludes cathode-only binder/GDL/waterproofing entries,
 * which remain in SURFACE_TREATMENTS for future cathode-layer modeling in Issue #5).
 */
export const ANODE_SURFACE_TREATMENTS: readonly SurfaceTreatmentEntry[] = SURFACE_TREATMENTS.filter(
  (t) => t.scope !== 'cathode'
);

export function hasAnodeMaterial(id: string): boolean {
  return ANODE_MATERIALS.some((m) => m.id === id);
}

export function hasCathodeMaterial(id: string): boolean {
  return CATHODE_MATERIALS.some((m) => m.id === id);
}

export function hasSurfaceTreatment(id: string): boolean {
  return SURFACE_TREATMENTS.some((t) => t.id === id);
}

export function isAnodeSurfaceTreatment(id: string): boolean {
  return ANODE_SURFACE_TREATMENTS.some((t) => t.id === id);
}

export function hasMembraneMaterial(id: string): boolean {
  return MEMBRANE_MATERIALS.some((m) => m.id === id);
}

export function getAnodeMaterial(id: string): ElectrodeMaterialEntry {
  return ANODE_MATERIALS.find((m) => m.id === id) ?? ANODE_MATERIALS[0];
}

export function getCathodeMaterial(id: string): ElectrodeMaterialEntry {
  return CATHODE_MATERIALS.find((m) => m.id === id) ?? CATHODE_MATERIALS[0];
}

export function getSurfaceTreatment(id: string): SurfaceTreatmentEntry {
  return SURFACE_TREATMENTS.find((t) => t.id === id) ?? SURFACE_TREATMENTS[0];
}

export function getMembraneMaterial(id: string): MembraneMaterialEntry {
  return MEMBRANE_MATERIALS.find((m) => m.id === id) ?? MEMBRANE_MATERIALS[0];
}
