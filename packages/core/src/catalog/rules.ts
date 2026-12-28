import { Result, Schema } from "effect";

import { diagnosticSeveritySchema } from "../domain/diagnostic.ts";
import type { Diagnostic } from "../domain/diagnostic.ts";
import { decodeStrictResult } from "../schema/decode.ts";
import { formatCitationLabel } from "./bibliography.ts";
import rulesJson from "./rules.json" with { type: "json" };

const ruleDomainSchema = Schema.Literals([
  "accessibility",
  "charts",
  "dashboards",
  "layout",
  "maps",
  "multiples",
  "perception",
  "tables",
  "time-series",
]);

const ruleLayerSchema = Schema.Literals(["render", "spec"]);

const ruleStrengthSchema = Schema.Literals([
  "advisory",
  "contested",
  "default",
  "hard",
]);

/** Named XVX rule profiles separating default, analytical, publication, accessibility, and strict sets. */
export const ruleProfileSchema = Schema.Literals([
  "accessibility",
  "analytical",
  "default",
  "publication",
  "strict",
]);

export type RuleProfile = typeof ruleProfileSchema.Type;

const ruleSourceRefSchema = Schema.Struct({
  id: Schema.String,
  locator: Schema.optional(Schema.String),
  stance: Schema.Literals(["conflicts", "limits", "supports"]),
});

/** Effect Schema for W3C ACT-structured built-in XVX rule metadata. */
export const ruleMetadataSchema = Schema.Struct({
  applicability: Schema.String,
  defaultSeverity: diagnosticSeveritySchema,
  domain: ruleDomainSchema,
  expectation: Schema.String,
  id: Schema.String,
  layer: ruleLayerSchema,
  profiles: Schema.Array(ruleProfileSchema),
  remediation: Schema.String,
  sources: Schema.Array(ruleSourceRefSchema),
  strength: ruleStrengthSchema,
  summary: Schema.String,
});

export type RuleMetadata = typeof ruleMetadataSchema.Type;

/** Synthesized W3C ACT-structured metadata for every built-in XVX rule. */
export const RULE_CATALOG: readonly RuleMetadata[] = Result.getOrThrow(
  decodeStrictResult(
    "catalog.rules",
    Schema.Array(ruleMetadataSchema)
  )(rulesJson)
);

const RULE_BY_ID = new Map(RULE_CATALOG.map((rule) => [rule.id, rule]));

/** Looks up built-in rule metadata by rule identifier. */
export const getRuleMetadata = (ruleId: string) => RULE_BY_ID.get(ruleId);

/** Formats concise author-year-locator citations for a built-in rule. */
export const formatRuleCitations = (ruleId: string) => {
  const meta = RULE_BY_ID.get(ruleId);

  if (meta === undefined) {
    return "W3C WCAG 2.2 / Chartability";
  }

  return meta.sources
    .filter((ref) => ref.stance === "supports")
    .map((ref) => {
      const base = formatCitationLabel(ref.id);

      return ref.locator === undefined ? base : `${base}, ${ref.locator}`;
    })
    .join("; ");
};

/** Filters diagnostics to rules enabled by a named XVX profile. */
export const filterDiagnosticsByProfile = (
  diagnostics: readonly Diagnostic[],
  profile: RuleProfile
) =>
  diagnostics.filter((item) => {
    if (item.ruleId.startsWith("a11y/") && !RULE_BY_ID.has(item.ruleId)) {
      return (
        profile === "default" ||
        profile === "accessibility" ||
        profile === "publication" ||
        profile === "strict"
      );
    }

    const meta = RULE_BY_ID.get(item.ruleId);

    return meta === undefined ? true : meta.profiles.includes(profile);
  });
