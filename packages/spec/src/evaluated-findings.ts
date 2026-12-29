import { formatRuleCitations, getRuleMetadata } from "@xvx/core";
import type {
  Diagnostic,
  DiagnosticLocation,
  DiagnosticSeverity,
  RuleOutcome,
} from "@xvx/core";
import type { Schema } from "effect";

import { MAX_PIE_SLICES } from "./compiled-marks.ts";
import type { ChoroplethTarget } from "./compiled-marks.ts";
import { locateRawVega, locateVegaLite } from "./source-location.ts";
import type { RangeLookup } from "./source-location.ts";
import type { EvaluatedVegaSpec } from "./vega-eval.ts";

/** Builds a standardized XVX diagnostic using catalog defaults for remediation and expectation. */
export const makeSpecDiagnostic = (
  ruleId: string,
  location: DiagnosticLocation,
  message: string,
  outcome: RuleOutcome,
  severity: DiagnosticSeverity,
  fix?: string,
  why?: string
) => {
  const meta = getRuleMetadata(ruleId);

  return {
    citation: formatRuleCitations(ruleId),
    fix: fix ?? meta?.remediation ?? "Check the chart manually.",
    location,
    message,
    outcome,
    ruleId,
    severity,
    why:
      why ?? meta?.expectation ?? "Specification violates figure design rule.",
  } satisfies Diagnostic;
};

/** Emits a `spec/incomplete-evaluation` cantTell diagnostic for the given URI. */
export const incompleteSpecDiagnostic = (uri: string, message: string) =>
  makeSpecDiagnostic(
    "spec/incomplete-evaluation",
    { uri },
    message,
    "cantTell",
    "note"
  );

const checkBarZeroBaseline = (
  evaluated: EvaluatedVegaSpec,
  doc: RangeLookup,
  uri: string,
  raw: boolean
) => {
  const ruleId = "chart/bar-zero-baseline";
  const severity = getRuleMetadata(ruleId)?.defaultSeverity ?? "error";
  const diagnostics: Diagnostic[] = [];

  if (evaluated.unresolvedBarPaths.length > 0) {
    const [first] = evaluated.unresolvedBarPaths;

    const location = raw
      ? locateRawVega(doc, evaluated.sourceSpec, uri, [first?.markPath])
      : locateVegaLite(doc, evaluated.sourceSpec, uri, first?.markName, [
          ["mark"],
        ]);

    diagnostics.push(
      makeSpecDiagnostic(
        ruleId,
        location,
        "Compiled bar mark encoding could not be decoded for zero-baseline verification.",
        "cantTell",
        "note",
        "Verify manually that bar lengths start at a zero baseline."
      )
    );
  }

  for (const bar of evaluated.magnitudeBars) {
    const location = raw
      ? locateRawVega(doc, evaluated.sourceSpec, uri, [
          bar.scalePath,
          bar.markPath,
        ])
      : locateVegaLite(doc, evaluated.sourceSpec, uri, bar.markName, [
          ["encoding", bar.axis, "scale"],
          ["encoding", bar.axis],
          ["mark"],
        ]);

    if (bar.domain === null) {
      diagnostics.push(
        makeSpecDiagnostic(
          ruleId,
          location,
          bar.blocked
            ? `Magnitude bar chart ${bar.axis}-axis scale '${bar.scaleName}' could not be evaluated because external data URL loading is disabled offline.`
            : `Magnitude bar chart ${bar.axis}-axis scale '${bar.scaleName}' domain could not be resolved.`,
          "cantTell",
          "note",
          bar.blocked
            ? "Provide inline data or evaluate the chart with accessible data so XVX can verify the realized zero baseline."
            : "Verify manually that each panel's realized bar scale includes zero, or share the scale across panels."
        )
      );
      continue;
    }

    const [minValue, maxValue] = bar.domain;

    if (minValue > 0 || maxValue < 0) {
      diagnostics.push(
        makeSpecDiagnostic(
          ruleId,
          location,
          `Magnitude bar chart ${bar.axis}-axis domain [${minValue}, ${maxValue}] excludes zero.`,
          "failed",
          severity,
          `Include 0 in the ${bar.axis}-axis scale (remove zero: false or widen domain), or switch to a dot plot (point mark) if small differences around a high baseline are the focus.`
        )
      );
    }
  }

  return diagnostics;
};

const checkPieCardinality = (
  evaluated: EvaluatedVegaSpec,
  doc: RangeLookup,
  uri: string,
  raw: boolean
) => {
  const ruleId = "chart/no-pie-high-cardinality";
  const severity = getRuleMetadata(ruleId)?.defaultSeverity ?? "warning";
  const diagnostics: Diagnostic[] = [];

  for (const pie of evaluated.pieMarks) {
    const location = raw
      ? locateRawVega(doc, evaluated.sourceSpec, uri, [
          pie.dataPath,
          pie.markPath,
        ])
      : locateVegaLite(doc, evaluated.sourceSpec, uri, pie.markName, [
          ["data", "values"],
          ["data"],
          ["mark"],
        ]);

    if (pie.unresolved) {
      diagnostics.push(
        makeSpecDiagnostic(
          ruleId,
          location,
          pie.blocked
            ? "Pie/donut slice count could not be verified because external data URL loading is disabled offline."
            : "Pie/donut slice count could not be resolved from nested or faceted data.",
          "cantTell",
          "note",
          pie.blocked
            ? "Provide inline data so XVX can count realized pie slices offline."
            : "Verify manually that each pie/donut panel stays within five slices."
        )
      );
    }

    if (pie.failingPanelCount > 0) {
      diagnostics.push(
        makeSpecDiagnostic(
          ruleId,
          location,
          pie.panelCount > 1
            ? `Pie/donut arc chart exceeds ${MAX_PIE_SLICES} slices in ${pie.failingPanelCount} of ${pie.panelCount} panels (maximum ${pie.sliceCount} slices).`
            : `Pie/donut arc chart renders ${pie.sliceCount} slices (XVX default maximum ${MAX_PIE_SLICES}).`,
          "failed",
          severity
        )
      );
    }
  }

  return diagnostics;
};

const mapDiagnosticsForTarget = (
  map: ChoroplethTarget,
  sourceSpec: Schema.Json,
  doc: RangeLookup,
  uri: string,
  raw: boolean
) => {
  const diagnostics: Diagnostic[] = [];

  const projLocation = raw
    ? locateRawVega(doc, sourceSpec, uri, [
        map.projectionPath,
        ["config", "projection"],
        map.markPath,
      ])
    : locateVegaLite(doc, sourceSpec, uri, map.markName, [
        ["projection", "type"],
        ["projection"],
        ["mark"],
      ]);

  if (map.mercator) {
    diagnostics.push(
      makeSpecDiagnostic(
        "map/no-mercator-choropleth",
        projLocation,
        "Area-encoded geoshape choropleth uses Mercator projection; switch to an equal-area projection.",
        "failed",
        getRuleMetadata("map/no-mercator-choropleth")?.defaultSeverity ??
          "error"
      )
    );
  }

  if (map.unresolvedProjection) {
    diagnostics.push(
      makeSpecDiagnostic(
        "map/no-mercator-choropleth",
        projLocation,
        "The choropleth projection is signal-driven and cannot be verified statically.",
        "cantTell",
        "note"
      )
    );
  }

  if (map.quantitative) {
    const channelLocation = raw
      ? locateRawVega(doc, sourceSpec, uri, [map.markPath])
      : locateVegaLite(doc, sourceSpec, uri, map.markName, [
          ["encoding", map.channel, "field"],
          ["encoding", "color", "field"],
          ["encoding", "fill", "field"],
          ["encoding", "opacity", "field"],
          ["encoding", "fillOpacity", "field"],
          ["encoding", map.channel],
          ["mark"],
        ]);

    diagnostics.push(
      makeSpecDiagnostic(
        "map/choropleth-normalized",
        channelLocation,
        "Choropleth color field normalization cannot be verified from the specification alone.",
        "cantTell",
        getRuleMetadata("map/choropleth-normalized")?.defaultSeverity ?? "note"
      )
    );
  }

  return diagnostics;
};

const checkCompiledTimeSeries = (
  evaluated: EvaluatedVegaSpec,
  doc: RangeLookup,
  uri: string,
  raw: boolean
) => {
  const ruleId = "timeseries/temporal-axis-orientation";
  const severity = getRuleMetadata(ruleId)?.defaultSeverity ?? "warning";

  return evaluated.verticalTimeSeriesMarks.map((target) => {
    const location = raw
      ? locateRawVega(doc, evaluated.sourceSpec, uri, [target.markPath])
      : locateVegaLite(doc, evaluated.sourceSpec, uri, target.markName, [
          ["encoding", "y"],
          ["mark"],
        ]);

    return makeSpecDiagnostic(
      ruleId,
      location,
      `Time-series ${target.markType} chart maps temporal field to y-axis instead of horizontal x-axis.`,
      "failed",
      severity
    );
  });
};

/** Converts an evaluated Vega/Vega-Lite spec result into source-located XVX diagnostics. */
export const collectEvaluatedFindings = (
  evaluated: EvaluatedVegaSpec,
  doc: RangeLookup,
  uri: string,
  raw: boolean
) => {
  const diagnostics = [
    ...checkBarZeroBaseline(evaluated, doc, uri, raw),
    ...checkPieCardinality(evaluated, doc, uri, raw),
    ...evaluated.choropleths.flatMap((map) =>
      mapDiagnosticsForTarget(map, evaluated.sourceSpec, doc, uri, raw)
    ),
    ...checkCompiledTimeSeries(evaluated, doc, uri, raw),
  ];

  if (
    evaluated.blockedExternal &&
    !evaluated.magnitudeBars.some((bar) => bar.blocked) &&
    !evaluated.pieMarks.some((pie) => pie.blocked)
  ) {
    diagnostics.push(
      incompleteSpecDiagnostic(
        uri,
        "Offline evaluation blocked an external data URL."
      )
    );
  }

  return diagnostics;
};
