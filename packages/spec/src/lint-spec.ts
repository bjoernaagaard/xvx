import { Document, Ruleset, Spectral } from "@stoplight/spectral-core";
import type { IRuleResult } from "@stoplight/spectral-core";
import { Json } from "@stoplight/spectral-parsers";
import { Resolver } from "@stoplight/spectral-ref-resolver";
import { formatRuleCitations, getRuleMetadata } from "@xvx/core";
import type { Diagnostic, DiagnosticSeverity } from "@xvx/core";
import { Effect, Result } from "effect";

import { MAX_PIE_SLICES } from "./compiled-marks.ts";
import { isGroupPath } from "./raw-rules.ts";
import {
  VEGA_RULESET,
  VEGA_VALIDATION,
  XVX_SPECTRAL_RULESET,
} from "./ruleset.ts";
import { SpecLintError } from "./spec-error.ts";
import { prepareVegaSource } from "./spec-source.ts";
import { isViewPath } from "./spectral-functions.ts";
import { evaluateVegaSpec, runVega } from "./vega-eval.ts";
import type { EvaluatedVegaSpec } from "./vega-eval.ts";

const liteChecks = new Ruleset(XVX_SPECTRAL_RULESET);
const vegaValidation = new Ruleset(VEGA_VALIDATION);
const vegaChecks = new Ruleset(VEGA_RULESET);

const runSpectral = (source: string, uri: string, ruleset: Ruleset) =>
  Effect.tryPromise({
    catch: () =>
      new SpecLintError({
        cause: "Unable to inspect specification",
        stage: "spectral",
      }),
    try: async () => {
      const spectral = new Spectral({
        resolver: new Resolver({ resolvers: {} }),
      });

      spectral.setRuleset(ruleset);

      const document = new Document(source, Json, uri);

      return { document, results: await spectral.run(document) };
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

const incomplete = (uri: string, message: string) => {
  const ruleId = "spec/incomplete-evaluation";
  const meta = getRuleMetadata(ruleId);

  const notice: Diagnostic = {
    citation: formatRuleCitations(ruleId),
    fix: meta?.remediation ?? "Check the chart manually.",
    location: { uri },
    message,
    outcome: "cantTell",
    ruleId,
    severity: "note",
    why: meta?.expectation ?? "Could not evaluate the chart offline.",
  };

  return notice;
};

const mapSpectralResult = (result: IRuleResult, uri: string) => {
  const ruleId = String(result.code);

  if (result.message === "Palette exceeds the offline comparison limit.") {
    return incomplete(uri, result.message);
  }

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
        fix: bar.blocked
          ? "Provide inline data so XVX can verify the realized zero baseline offline."
          : `Check that the realized ${bar.axis}-axis domain includes zero in each panel.`,
        location: { path: `encoding.${bar.axis}.scale`, uri },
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
    if (pie.unresolved) {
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
    }

    if (pie.failingPanelCount > 0) {
      diagnostics.push({
        citation: formatRuleCitations(ruleId),
        fix:
          meta?.remediation ??
          "Use a sorted horizontal bar chart for more than five categories, or group minor categories into an explicit 'Other' slice.",
        location: { path: "data.values", uri },
        message:
          pie.panelCount > 1
            ? `Pie/donut arc chart exceeds ${MAX_PIE_SLICES} slices in ${pie.failingPanelCount} of ${pie.panelCount} panels (maximum ${pie.sliceCount} slices).`
            : `Pie/donut arc chart renders ${pie.sliceCount} slices (XVX default maximum ${MAX_PIE_SLICES}).`,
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

  if (evaluated.hasUnresolvedProjection) {
    const ruleId = "map/no-mercator-choropleth";
    const meta = getRuleMetadata(ruleId);
    diagnostics.push({
      ruleId,
      severity: "note",
      outcome: "cantTell",
      location: { uri },
      citation: formatRuleCitations(ruleId),
      message:
        "The choropleth projection is signal-driven and cannot be verified statically.",
      fix: meta?.remediation ?? "Check the projection manually.",
      why: meta?.expectation ?? "Projection affects area comparisons.",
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
        "Choropleth field normalization cannot be verified from the specification alone.",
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

const findings = (
  evaluated: EvaluatedVegaSpec,
  uri: string,
  document: Pick<Document, "getRangeForJsonPath">
) => {
  const diagnostics = [
    ...checkBarZeroBaseline(evaluated, uri),
    ...checkPieCardinality(evaluated, uri),
    ...checkCompiledMaps(evaluated, uri),
    ...checkCompiledTimeSeries(evaluated, uri),
  ];

  if (
    evaluated.blockedExternal &&
    !evaluated.magnitudeBars.some((bar) => bar.blocked) &&
    !evaluated.pieMarks.some((pie) => pie.blocked)
  ) {
    diagnostics.push(
      incomplete(uri, "Offline evaluation blocked an external data URL.")
    );
  }

  const unit = document.getRangeForJsonPath(["mark"], false);

  return diagnostics.map((entry) => {
    const { path } = entry.location;

    return unit &&
      path !== undefined &&
      document.getRangeForJsonPath(path.split("."), false)
      ? entry
      : { ...entry, location: { uri } };
  });
};

const LIMIT_MESSAGE =
  "The specification exceeds the limits of offline evaluation.";

const LEGACY_MESSAGE =
  "The bundled Vega 6 schema or runtime could not verify this Vega 5 specification.";

const evaluationNotice = (
  error: SpecLintError,
  uri: string,
  legacy: boolean
) => {
  if (error.stage === "limits") {
    return incomplete(uri, LIMIT_MESSAGE);
  }

  if (error.stage === "canvas") {
    return incomplete(
      uri,
      "This transform requires a canvas unavailable during offline evaluation."
    );
  }

  if (error.stage === "scheme") {
    return incomplete(
      uri,
      "The named color scheme is unavailable in the bundled Vega runtime."
    );
  }

  return legacy ? incomplete(uri, LEGACY_MESSAGE) : null;
};

/** Lints a Vega-Lite JSON specification offline using Spectral rules and native Vega evaluation. */
export const lintVegaLiteSpec = (source: string, uri: string) =>
  Effect.gen(function* lintSpec() {
    const { document, results } = yield* runSpectral(source, uri, liteChecks);

    const diagnostics = results
      .filter(
        ({ code, path }) =>
          code !== "color/no-rainbow-palette" ||
          path[0] === "config" ||
          isViewPath(path.slice(0, path.lastIndexOf("encoding")))
      )
      .map((result) => mapSpectralResult(result, uri));

    const evaluated = yield* Effect.result(evaluateVegaSpec(source));

    if (Result.isFailure(evaluated)) {
      const error = evaluated.failure;

      const notice =
        error instanceof SpecLintError
          ? evaluationNotice(error, uri, false)
          : null;

      if (notice) {
        return [...diagnostics, notice];
      }

      return yield* error;
    }

    const all: readonly Diagnostic[] = [
      ...diagnostics,
      ...findings(evaluated.success, uri, document),
    ];

    return all;
  });

/** Validates raw Vega 5/6 JSON against the bundled Vega 6 schema, then evaluates offline.
 * Incompatible v5 constructs and blocked data produce advisory cantTell results.
 * Guarded transforms and interpreted expressions still run synchronously. Apply external
 * CPU and memory limits when evaluating hostile input.
 */
export const lintVegaSpec = (source: string, uri: string) =>
  Effect.gen(function* lintRaw() {
    const { spec, legacy } = yield* prepareVegaSource(source);

    const { results: validation } = yield* runSpectral(
      source,
      uri,
      vegaValidation
    );

    if (validation.length > 0) {
      if (legacy) {
        return [incomplete(uri, LEGACY_MESSAGE)];
      }

      return yield* new SpecLintError({
        cause: "Invalid Vega specification",
        stage: "spectral",
      });
    }

    const { document, results } = yield* runSpectral(source, uri, vegaChecks);

    const diagnostics = results
      .filter(
        (result) =>
          result.code !== "color/no-rainbow-palette" ||
          isGroupPath(
            result.path.slice(
              0,
              Math.max(
                result.path.lastIndexOf("scales"),
                result.path.lastIndexOf("config")
              )
            )
          )
      )
      .map((result) => mapSpectralResult(result, uri));

    const evaluated = yield* Effect.result(runVega(spec, true));

    if (Result.isFailure(evaluated)) {
      const notice = evaluationNotice(evaluated.failure, uri, legacy);

      if (notice) {
        return [...diagnostics, notice];
      }

      return yield* evaluated.failure;
    }

    const all: readonly Diagnostic[] = [
      ...diagnostics,
      ...findings(evaluated.success, uri, document),
    ];

    return all;
  });
