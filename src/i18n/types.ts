export type Locale = 'en' | 'pl';

export type AppMode = 'explore' | 'research';

export interface TranslationDictionary {
  app: {
    title: string;
    subtitle: string;
    languageLabel: string;
    modeSwitchLabel: string;
    topologyLabel: string;
    themeLabel: string;
    themeLight: string;
    themeDark: string;
    illustrativeBadge: string;
    fidelityBadgePrefix: string;
  };
  topologies: {
    'air-cathode-mfc': {
      shortName: string;
      name: string;
      tagline: string;
    };
    'dual-chamber-hcell': {
      shortName: string;
      name: string;
      tagline: string;
    };
  };
  modes: {
    explore: {
      name: string;
      shortLabel: string;
      description: string;
    };
    research: {
      name: string;
      shortLabel: string;
      description: string;
    };
  };
  visualModes: {
    static: string;
    biofilm: string;
    flow: string;
    legend: string;
    show: string;
    hide: string;
    exportStl: string;
    exportObj: string;
    resetCamera: string;
  };
  reactorParts: {
    anodeChamber: string;
    cathodeChamber: string;
    anodeElectrode: string;
    cathodeElectrode: string;
    membrane: string;
    biofilm: string;
    externalCircuit: string;
    airCathodeWindow: string;
    tieRods: string;
    tubing: string;
    referenceProbe: string;
    wastewaterInlet: string;
    effluentOutlet: string;
  };
  parameters: {
    externalResistance: string;
    openCircuitToggle: string;
    manualInternalResistance: string;
    initialCod: string;
    currentCod: string;
    initialBiomass: string;
    reactorVolume: string;
    electrodeArea: string;
    electrodeSpacing: string;
    electrolyteConductivity: string;
    temperature: string;
    ph: string;
    flowRate: string;
    anodeMaterial: string;
    cathodeMaterial: string;
    surfaceTreatment: string;
    cathodeTreatmentDeferredNote: string;
    membraneType: string;
    microbeSpecies: string;
    operationMode: string;
    batchMode: string;
    continuousMode: string;
    chamberWidth: string;
    chamberHeight: string;
    chamberDepth: string;
    geometryVolumeNote: string;
    l0ControlsDisabledNote: string;
    deriveResistance: string;
    snapMedian: string;
    corpusRangePrefix: string;
  };
  metrics: {
    voltage: string;
    current: string;
    power: string;
    powerDensity: string;
    currentDensity: string;
    codRemaining: string;
    codRemoved: string;
    coulombicEfficiency: string;
    cumulativeEnergy: string;
    biomass: string;
    openCircuitVoltage: string;
    internalResistance: string;
    areaToVolume: string;
  };
  timeline: {
    play: string;
    pause: string;
    reset: string;
    step: string;
    seek: string;
    speed: string;
    elapsedTime: string;
    days: string;
    hours: string;
    preset30Days: string;
    phases: {
      inoculation: string;
      nucleation: string;
      maturation: string;
      steady: string;
      depletion: string;
    };
  };
  explore: {
    guidedTitle: string;
    steps: {
      wastewaterFeed: string;
      biofilmOxidation: string;
      electronHarvest: string;
      protonBalanceAndPower: string;
    };
    scenariosTitle: string;
    scenarioStartup: string;
    scenarioPeakPower: string;
    scenarioDepletion: string;
    scenarioAirVsHcell: string;
    analogyPowerLabel: string;
    analogyWaterLabel: string;
    cameraViews: {
      overview: string;
      cutaway: string;
      exploded: string;
      microscope: string;
    };
  };
  research: {
    tabs: {
      parameters: string;
      analyze: string;
      runs: string;
    };
    sections: {
      operating: string;
      materials: string;
      biology: string;
      geometry: string;
    };
    fidelitySelector: string;
    provenanceLabel: string;
    provenanceTags: {
      illustrative: string;
      literature: string;
      calibrated: string;
    };
    polarizationSweep: string;
    lossBreakdown: string;
    sensitivityTornado: string;
    physicsChecks: string;
    conservationLedger: string;
    scheduledEvents: string;
    equationsInspector: string;
    exportJson: string;
    exportCsv: string;
    importManifest: string;
    twoDFallback: string;
    lossLabels: {
      terminal: string;
      anodeAct: string;
      cathodeAct: string;
      ohmic: string;
      concentration: string;
      unclosedSurplus: string;
      electrolyteR: string;
      membraneR: string;
      electrodesR: string;
      contactsR: string;
      statusSupplyLimited: string;
      statusTransportLimited: string;
      statusOpenCircuit: string;
      statusNoFeasible: string;
    };
    codBalanceResidual: string;
    voltageBalanceResidual: string;
    runs: {
      saveCurrent: string;
      quickPairCompare: string;
      savedRunsTitle: string;
      emptyRuns: string;
      compareTitle: string;
      assignA: string;
      assignB: string;
      loadRun: string;
      deleteRun: string;
      slotA: string;
      slotB: string;
      deltaCol: string;
      attributionNote: string;
    };
  };
  warnings: {
    illustrativeOnly: string;
    outOfRange: string;
    temperatureOutOfRange: string;
    phOutOfRange: string;
    tightSpacingOxygenCrossover: string;
    supplyLimited: string;
    transportLimited: string;
    noFeasibleSolution: string;
    webglFallbackActive: string;
    invalidManifest: string;
  };
  units: {
    volts: string;
    millivolts: string;
    amperes: string;
    milliamperes: string;
    watts: string;
    milliwatts: string;
    wattsPerM2: string;
    milliwattsPerM2: string;
    amperesPerM2: string;
    ohms: string;
    kgCodPerM3: string;
    mgPerL: string;
    celsius: string;
    kelvin: string;
    wattHours: string;
    percent: string;
    centimeters: string;
    squareCm: string;
    milliliters: string;
    siemensPerM: string;
    perMeter: string;
  };
}
