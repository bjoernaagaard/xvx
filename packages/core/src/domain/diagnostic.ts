import { Schema } from "effect";

export const ruleOutcomeSchema = Schema.Literals([
  "passed",
  "failed",
  "inapplicable",
  "cantTell",
]);

export type RuleOutcome = typeof ruleOutcomeSchema.Type;

export const diagnosticSeveritySchema = Schema.Literals([
  "error",
  "warning",
  "note",
]);

export type DiagnosticSeverity = typeof diagnosticSeveritySchema.Type;

export const diagnosticLocationSchema = Schema.Struct({
  column: Schema.optional(Schema.Finite),
  fragment: Schema.optional(Schema.String),
  line: Schema.optional(Schema.Finite),
  path: Schema.optional(Schema.String),
  selector: Schema.optional(Schema.String),
  uri: Schema.String,
});

export type DiagnosticLocation = typeof diagnosticLocationSchema.Type;

export const diagnosticSchema = Schema.Struct({
  citation: Schema.String,
  fix: Schema.String,
  location: diagnosticLocationSchema,
  message: Schema.String,
  outcome: ruleOutcomeSchema,
  ruleId: Schema.String,
  severity: diagnosticSeveritySchema,
  why: Schema.String,
});

export type Diagnostic = typeof diagnosticSchema.Type;
