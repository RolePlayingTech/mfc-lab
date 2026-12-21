import type { ValueProvenanceStatus } from '../../data/catalogs/provenance.ts';
import type { ModelFidelity, ReactorTopology } from '../../simulation/types.ts';

/**
 * Independent epistemic provenance classification (AGENTS.md §3).
 * Answers "where does this number/relation come from?" — strictly separate
 * from whether the source was verified or validated for this reactor.
 */
export type DocProvenanceClass =
  | 'measured'
  | 'literature_range'
  | 'fitted'
  | 'calculated'
  | 'assumed_illustrative'
  | 'unknown';

/**
 * Independent source-verification and implementation-audit status (AGENTS.md §3).
 * Answers "was the cited primary evidence actually checked and does code match it?"
 */
export type DocVerificationClass =
  | 'source_verified'
  | 'abstract_or_index_only'
  | 'not_checked_inaccessible'
  | 'conflicting_evidence'
  | 'known_implementation_defect';

export type DocSectionId =
  | 'sec-overview'
  | 'sec-modes-topologies'
  | 'sec-constants-thermo'
  | 'sec-parameters-controls'
  | 'sec-equations-numerical'
  | 'sec-outputs-states'
  | 'sec-catalogs'
  | 'sec-visuals-exports'
  | 'sec-validation-defects'
  | 'sec-glossary-bibliography';

export type DocQuantityCategory =
  | 'constant'
  | 'thermodynamics'
  | 'control_config'
  | 'research_override'
  | 'state_var'
  | 'derived_output'
  | 'diagnostic'
  | 'visual_or_export';

export type DocWorkflowMode =
  | 'reference'
  | 'experiment'
  | 'calibration'
  | 'uncertainty'
  | 'export';

export interface BilingualText {
  readonly en: string;
  readonly pl: string;
}

export interface SourceLocator {
  readonly file: string;
  readonly symbol: string;
}

export type CitationKind =
  | 'primary_study'
  | 'upstream_catalog'
  | 'reference_textbook'
  | 'manufacturer_datasheet'
  | 'review_or_secondary';

export interface DocCitationRecord {
  readonly id: string;
  readonly shortLabel: string;
  readonly authors: string;
  readonly year: number | string;
  readonly title: string;
  readonly venue: string;
  readonly doi?: string;
  readonly url?: string;
  readonly citationKind: CitationKind;
  readonly locator: BilingualText;
  readonly originalUnitsAndConditions: BilingualText;
  readonly conversionOrDerivation: BilingualText;
  readonly license: string;
  readonly verification: DocVerificationClass;
  readonly verificationNote: BilingualText;
  readonly appliesTo: readonly string[];
}

export interface DocQuantityEntry {
  readonly id: string;
  readonly inventoryKey: string;
  readonly category: DocQuantityCategory;
  readonly sectionId: DocSectionId;
  readonly symbol: string;
  readonly name: BilingualText;
  readonly meaning: BilingualText;
  readonly canonicalUnit: string;
  readonly displayUnits: string;
  readonly physicalBasis: BilingualText;
  readonly nominalOrFormula: BilingualText;
  readonly rangeOrDomain: BilingualText;
  readonly effectiveVsNominal: BilingualText;
  readonly applicability: {
    readonly topologies: readonly ReactorTopology[];
    readonly fidelities: readonly ModelFidelity[];
    readonly modes: readonly DocWorkflowMode[];
  };
  readonly provenance: DocProvenanceClass;
  readonly verification: DocVerificationClass;
  readonly uncertaintyOrSensitivity: BilingualText;
  readonly dependencies: readonly string[];
  readonly limitations: BilingualText;
  readonly sourceLocator: SourceLocator;
  readonly citationIds: readonly string[];
  readonly relatedDefectIssues?: readonly number[];
  readonly displayOnlyOrUnwired?: boolean;
}

export interface DocEquationSymbolDef {
  readonly symbol: string;
  readonly unit: string;
  readonly meaning: BilingualText;
}

export interface DocEquationSpec {
  readonly id: string;
  readonly code: string;
  readonly sectionId: DocSectionId;
  readonly title: BilingualText;
  readonly topologies: readonly ReactorTopology[];
  readonly fidelities: readonly ModelFidelity[];
  readonly formulaLines: readonly string[];
  readonly symbolDefinitions: readonly DocEquationSymbolDef[];
  readonly derivationAndRationale: BilingualText;
  readonly signConvention: BilingualText;
  readonly numericalMethod: BilingualText;
  readonly boundaryAndInitialConditions: BilingualText;
  readonly limitations: BilingualText;
  readonly provenance: DocProvenanceClass;
  readonly verification: DocVerificationClass;
  readonly sourceLocator: SourceLocator;
  readonly citationIds: readonly string[];
  readonly relatedDefectIssues?: readonly number[];
}

export interface DocDefectRecord {
  readonly issueNumber: number;
  readonly resolutionState: 'open' | 'resolved';
  readonly title: BilingualText;
  readonly severity: 'critical' | 'high' | 'medium' | 'info';
  readonly category:
    | 'scientific_model'
    | 'catalog_citation'
    | 'metadata_solver'
    | 'validation_gap'
    | 'visual_export'
    | 'deployment_safety';
  readonly statusNote: BilingualText;
  readonly affectedAnchors: readonly string[];
  readonly fileLocators: readonly string[];
}

export interface DocValidationProtocol {
  readonly id: string;
  readonly title: BilingualText;
  readonly objective: BilingualText;
  readonly controlledVariables: BilingualText;
  readonly observablesAndUnits: BilingualText;
  readonly acceptanceCriteria: BilingualText;
  readonly missingEvidence: BilingualText;
  readonly relatedIssues: readonly number[];
}

export interface DocGlossaryTerm {
  readonly id: string;
  readonly term: BilingualText;
  readonly symbol?: string;
  readonly definition: BilingualText;
  readonly relatedAnchors: readonly string[];
}

export interface DocExcludedItem {
  readonly id: string;
  readonly name: BilingualText;
  readonly rationale: BilingualText;
}

export interface DocCoverageRecord {
  readonly inventoryId: string;
  readonly domain:
    | 'physical_constant'
    | 'substrate_thermo'
    | 'config_control'
    | 'research_override'
    | 'state_variable'
    | 'circuit_output'
    | 'snapshot_output'
    | 'derived_ohmic_field'
    | 'loss_breakdown_field'
    | 'limiting_diagnosis_field'
    | 'stabilization_field'
    | 'l2_profile_field'
    | 'custom_anode_revision_field'
    | 'limiting_regime'
    | 'validation_warning'
    | 'anode_material'
    | 'cathode_material'
    | 'anode_treatment'
    | 'cathode_treatment'
    | 'gdl'
    | 'cathode_preset'
    | 'membrane'
    | 'microbe'
    | 'corpus_range'
    | 'published_benchmark'
    | 'explore_scenario'
    | 'inoculum_profile'
    | 'equation'
    | 'visual_or_export';
  readonly anchorId: string;
  readonly coverageGranularity: 'dedicated' | 'grouped';
  readonly sourceFile: string;
  readonly provenance: DocProvenanceClass;
  readonly verification: DocVerificationClass;
}

export function mapCatalogStatusToDocProvenance(
  status: ValueProvenanceStatus
): DocProvenanceClass {
  switch (status) {
    case 'measured':
      return 'measured';
    case 'literature_range':
      return 'literature_range';
    case 'fitted':
      return 'fitted';
    case 'illustrative':
      return 'assumed_illustrative';
    case 'unknown':
      return 'unknown';
  }
}
