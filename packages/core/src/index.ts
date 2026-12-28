export {
  BIBLIOGRAPHY,
  cslEntrySchema,
  formatCitationLabel,
} from "./catalog/bibliography.ts";

export type { CslEntry } from "./catalog/bibliography.ts";

export {
  filterDiagnosticsByProfile,
  formatRuleCitations,
  getRuleMetadata,
  RULE_CATALOG,
  ruleMetadataSchema,
  ruleProfileSchema,
} from "./catalog/rules.ts";

export type { RuleMetadata, RuleProfile } from "./catalog/rules.ts";

export {
  compositeBackgroundColors,
  findIndistinguishablePalettePairs,
  getColorAlpha,
  isTransparentColor,
  measureContrast,
} from "./domain/color.ts";

export type { ContrastMetrics, PalettePairIssue } from "./domain/color.ts";

export {
  diagnosticLocationSchema,
  diagnosticSchema,
  diagnosticSeveritySchema,
  ruleOutcomeSchema,
} from "./domain/diagnostic.ts";

export type {
  Diagnostic,
  DiagnosticLocation,
  DiagnosticSeverity,
  RuleOutcome,
} from "./domain/diagnostic.ts";

export { findLabelOverlaps } from "./domain/geometry.ts";

export type { LabelBox, LabelOverlap } from "./domain/geometry.ts";

export { toSarifLog } from "./domain/sarif.ts";

export {
  decodeLenient,
  decodeLenientResult,
  decodeStrict,
  decodeStrictResult,
} from "./schema/decode.ts";

export { SchemaDecodeError } from "./schema/schema-decode-error.ts";
