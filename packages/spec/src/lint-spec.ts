import { Document, Spectral } from "@stoplight/spectral-core";
import type { IRuleResult } from "@stoplight/spectral-core";
import { Json } from "@stoplight/spectral-parsers";
import { Resolver } from "@stoplight/spectral-ref-resolver";
import { formatRuleCitations, getRuleMetadata } from "@xvx/core";
import type { Diagnostic, DiagnosticSeverity } from "@xvx/core";
import { Effect } from "effect";

import { XVX_SPECTRAL_RULESET } from "./ruleset.ts";
import { SpecLintError } from "./spec-error.ts";
import { evaluateVegaSpec } from "./vega-eval.ts";
import type { EvaluatedVegaSpec } from "./vega-eval.ts";

const MAX_PIE_SLICES = 5;

const OFFLINE_RESOLVER = new Resolver({ resolvers: {} });

const runSpectral = (source: string, uri: string) =>
  Effect.tryPromise({
    catch: (cause) => new SpecLintError({ cause, stage: "spectral" }),
    try: async () => {
      const spectral = new Spectral({ resolver: OFFLINE_RESOLVER });
      spectral.setRuleset(XVX_SPECTRAL_RULESET);
      const doc = new Document(source, Json, uri);

      return await spectral.run(doc);
    },
  });

const mapSpectralSeverity = (severity: number) => {
  if (severity === 0) {
    return "error" satisfies DiagnosticSeverity;
  }

  if (severity === 1) {
    return "warning" satisfies DiagnosticSeverity;
  }

  return "note" satisfies DiagnosticSeverity;
};

const mapSpectralResult = (result: IRuleResult, uri: string) => {
  const ruleId = String(result.code);
  const meta = getRuleMetadata(ruleId);

  return {
    citation: formatRuleCitations(ruleId),
    fix:
      meta?.remediation ??
      "Adjust the Vega-Lite specification to satisfy the rule expectation.",
    location: {
      column: result.range.start.character + 1,
      line: result.range.start.line + 1,
      path: result.path.join("."),
      uri,
    },
    message: result.message,
    outcome: "failed",
    ruleId,
    severity: mapSpectralSeverity(result.severity),
    why: meta?.expectation ?? "Specification violates figure design rule.",
  } satisfies Diagnostic;
};

const checkBarZeroBaseline = (evaluated: EvaluatedVegaSpec, uri: string) => {
  const ruleId = "chart/bar-zero-baseline";
  const meta = getRuleMetadata(ruleId);
  const diagnostics: Diagnostic[] = [];

  if (evaluated.hasUnresolvedBarMark) {
    diagnostics.push({
      citation: formatRuleCitations(ruleId),
      fix: "Verify manually that bar lengths start at a zero baseline.",
      location: { path: "mark", uri },
      message:
        "Compiled bar mark encoding could not be decoded for zero-baseline verification.",
      outcome: "cantTell",
      ruleId,
      severity: "note",
      why:
        meta?.expectation ??
        "Bars encode magnitude by length from a baseline; truncating the baseline distorts perceived ratios.",
    });
  }

  for (const bar of evaluated.magnitudeBars) {
    if (bar.domain === null) {
      diagnostics.push({
        citation: formatRuleCitations(ruleId),
        fix: "Provide inline data or evaluate the chart with accessible data so XVX can verify the realized zero baseline.",
        location: { path: `scale.${bar.scaleName}`, uri },
        message: bar.blocked
          ? `Magnitude bar chart ${bar.axis}-axis scale '${bar.scaleName}' could not be evaluated because external data URL loading is disabled offline.`
          : `Magnitude bar chart ${bar.axis}-axis scale '${bar.scaleName}' domain could not be resolved.`,
        outcome: "cantTell",
        ruleId,
        severity: "note",
        why:
          meta?.expectation ??
          "Bars encode magnitude by length from a baseline; truncating the baseline distorts perceived ratios.",
      });
      continue;
    }

    const [minValue, maxValue] = bar.domain;
    const includesZero = minValue <= 0 && maxValue >= 0;

    if (!includesZero) {
      diagnostics.push({
        citation: formatRuleCitations(ruleId),
        fix: `Include 0 in the ${bar.axis}-axis scale (remove zero: false or widen domain), or switch to a dot plot (point mark) if small differences around a high baseline are the focus.`,
        location: { path: `encoding.${bar.axis}.scale`, uri },
        message: `Magnitude bar chart ${bar.axis}-axis domain [${minValue}, ${maxValue}] excludes zero.`,
        outcome: "failed",
        ruleId,
        severity: meta?.defaultSeverity ?? "error",
        why:
          meta?.expectation ??
          "Bars encode magnitude by length from a baseline; truncating the baseline distorts perceived ratios.",
      });
    }
  }

  return diagnostics;
};

const checkPieCardinality = (evaluated: EvaluatedVegaSpec, uri: string) => {
  const ruleId = "chart/no-pie-high-cardinality";
  const meta = getRuleMetadata(ruleId);
  const diagnostics: Diagnostic[] = [];

  for (const pie of evaluated.pieMarks) {
    if (pie.sliceCount === null) {
      diagnostics.push({
        citation: formatRuleCitations(ruleId),
        fix: pie.blocked
          ? "Provide inline data so XVX can count realized pie slices offline."
          : "Verify manually that each pie/donut panel stays within five slices.",
        location: { path: "data", uri },
        message: pie.blocked
          ? "Pie/donut slice count could not be verified because external data URL loading is disabled offline."
          : "Pie/donut slice count could not be resolved from nested or faceted data.",
        outcome: "cantTell",
        ruleId,
        severity: "note",
        why:
          meta?.expectation ??
          "Part-to-whole arc charts become hard to compare beyond five categories.",
      });
      continue;
    }

    if (pie.sliceCount > MAX_PIE_SLICES) {
      diagnostics.push({
        citation: formatRuleCitations(ruleId),
        fix:
          meta?.remediation ??
          "Use a sorted horizontal bar chart for more than five categories, or group minor categories into an explicit 'Other' slice.",
        location: { path: "data.values", uri },
        message: `Pie/donut arc chart renders ${pie.sliceCount} slices (XVX default maximum ${MAX_PIE_SLICES}).`,
        outcome: "failed",
        ruleId,
        severity: meta?.defaultSeverity ?? "warning",
        why:
          meta?.expectation ??
          "Part-to-whole arc charts become hard to compare beyond five categories.",
      });
    }
  }

  return diagnostics;
};

const checkCompiledMaps = (evaluated: EvaluatedVegaSpec, uri: string) => {
  const diagnostics: Diagnostic[] = [];

  if (evaluated.hasMercatorChoropleth) {
    const ruleId = "map/no-mercator-choropleth";
    const meta = getRuleMetadata(ruleId);

    diagnostics.push({
      citation: formatRuleCitations(ruleId),
      fix:
        meta?.remediation ??
        "Switch `projection.type` to an equal-area projection such as `equalEarth`, `albersUsa`, or `conicEqualArea`.",
      location: { path: "projection.type", uri },
      message:
        "Area-encoded geoshape choropleth uses Mercator projection; switch to an equal-area projection.",
      outcome: "failed",
      ruleId,
      severity: meta?.defaultSeverity ?? "error",
      why:
        meta?.expectation ??
        "Mercator projection inflates high-latitude areas on thematic maps.",
    });
  }

  if (evaluated.hasQuantitativeChoropleth) {
    const ruleId = "map/choropleth-normalized";
    const meta = getRuleMetadata(ruleId);

    diagnostics.push({
      citation: formatRuleCitations(ruleId),
      fix:
        meta?.remediation ??
        "Confirm the color field is normalized (rate, ratio, or density) rather than raw counts, or switch to proportional symbols.",
      location: { path: "encoding.color.field", uri },
      message:
        "Choropleth color field normalization cannot be verified from the Vega-Lite specification alone.",
      outcome: "cantTell",
      ruleId,
      severity: meta?.defaultSeverity ?? "note",
      why:
        meta?.expectation ??
        "Mapping unnormalized totals on a choropleth confounds data values with geographic area.",
    });
  }

  return diagnostics;
};

const checkCompiledTimeSeries = (evaluated: EvaluatedVegaSpec, uri: string) => {
  const ruleId = "timeseries/temporal-axis-orientation";
  const meta = getRuleMetadata(ruleId);

  return evaluated.verticalTimeSeriesMarks.map(
    (markType) =>
      ({
        citation: formatRuleCitations(ruleId),
        fix:
          meta?.remediation ??
          "Place the temporal field on `encoding.x` and the quantitative measure on `encoding.y`.",
        location: { path: "encoding.y", uri },
        message: `Time-series ${markType} chart maps temporal field to y-axis instead of horizontal x-axis.`,
        outcome: "failed",
        ruleId,
        severity: meta?.defaultSeverity ?? "warning",
        why:
          meta?.expectation ??
          "Time progresses horizontally along the x-axis while the measured quantity maps to the vertical y-axis.",
      }) satisfies Diagnostic
  );
};

/** Lints a Vega-Lite JSON specification offline using Spectral rules and native Vega evaluation. */
export const lintVegaLiteSpec = (source: string, uri: string) =>
  Effect.gen(function* lintSpec() {
    const [spectralResults, evaluated] = yield* Effect.all([
      runSpectral(source, uri),
      evaluateVegaSpec(source),
    ]);

    const spectralDiagnostics = spectralResults.map((result) =>
      mapSpectralResult(result, uri)
    );

    const diagnostics: readonly Diagnostic[] = [
      ...spectralDiagnostics,
      ...checkBarZeroBaseline(evaluated, uri),
      ...checkPieCardinality(evaluated, uri),
      ...checkCompiledMaps(evaluated, uri),
      ...checkCompiledTimeSeries(evaluated, uri),
    ];

    return diagnostics;
  });
