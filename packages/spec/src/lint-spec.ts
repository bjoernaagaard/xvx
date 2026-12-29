import { Ruleset, Spectral } from "@stoplight/spectral-core";
import type { IRuleResult } from "@stoplight/spectral-core";
import { Json } from "@stoplight/spectral-parsers";
import { Resolver } from "@stoplight/spectral-ref-resolver";
import type { Diagnostic, DiagnosticSeverity } from "@xvx/core";
import { Effect, Result } from "effect";

import {
  collectEvaluatedFindings,
  incompleteSpecDiagnostic,
  makeSpecDiagnostic,
} from "./evaluated-findings.ts";
import { isGroupPath } from "./raw-rules.ts";
import {
  VEGA_RULESET,
  VEGA_VALIDATION,
  XVX_SPECTRAL_RULESET,
} from "./ruleset.ts";
import { FigureDocument, hasDualYAxis } from "./source-location.ts";
import { SpecLintError } from "./spec-error.ts";
import { prepareVegaSource } from "./spec-source.ts";
import { isVegaLiteSchemePath } from "./spectral-functions.ts";
import { evaluateVegaSpec, runVega } from "./vega-eval.ts";
import type { EvaluatedVegaSpec } from "./vega-eval.ts";

const liteChecks = new Ruleset(XVX_SPECTRAL_RULESET);
const vegaValidation = new Ruleset(VEGA_VALIDATION);
const vegaChecks = new Ruleset(VEGA_RULESET);

const NOTICE_MESSAGES = {
  canvas:
    "This transform requires a canvas unavailable during offline evaluation.",
  limits: "The specification exceeds the limits of offline evaluation.",
  scheme: "The named color scheme is unavailable in the bundled Vega runtime.",
} as const;

const LEGACY_MESSAGE =
  "The bundled Vega 6 schema or runtime could not verify this Vega 5 specification.";

const createDocument = (source: string, uri: string) =>
  new FigureDocument(source, Json, uri);

type JsonDocument = ReturnType<typeof createDocument>;

const runSpectral = (doc: JsonDocument, ruleset: Ruleset) =>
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

      return await spectral.run(doc);
    },
  });

const mapSpectralSeverity = (severity: number) => {
  if (severity === 0) {
    return "error" satisfies DiagnosticSeverity;
  }

  return severity === 1
    ? ("warning" satisfies DiagnosticSeverity)
    : ("note" satisfies DiagnosticSeverity);
};

const mapSpectralResult = (result: IRuleResult, uri: string) => {
  const ruleId = String(result.code);

  if (result.message === "Palette exceeds the offline comparison limit.") {
    return incompleteSpecDiagnostic(uri, result.message);
  }

  return makeSpecDiagnostic(
    ruleId,
    {
      column: result.range.start.character + 1,
      line: result.range.start.line + 1,
      path: result.path.join("."),
      uri,
    },
    result.message,
    "failed",
    mapSpectralSeverity(result.severity)
  );
};

const evaluationNotice = (
  error: SpecLintError,
  uri: string,
  legacy: boolean
) => {
  if (
    error.stage === "limits" ||
    error.stage === "canvas" ||
    error.stage === "scheme"
  ) {
    return incompleteSpecDiagnostic(uri, NOTICE_MESSAGES[error.stage]);
  }

  return legacy ? incompleteSpecDiagnostic(uri, LEGACY_MESSAGE) : null;
};

const combineEvaluation = <Err>(
  diagnostics: readonly Diagnostic[],
  evaluated: Result.Result<EvaluatedVegaSpec, Err>,
  doc: FigureDocument,
  uri: string,
  raw: boolean,
  legacy: boolean
) =>
  Effect.gen(function* collectEvaluated() {
    if (Result.isFailure(evaluated)) {
      const error = evaluated.failure;

      const notice =
        error instanceof SpecLintError
          ? evaluationNotice(error, uri, legacy)
          : null;

      if (notice !== null) {
        return [...diagnostics, notice] satisfies readonly Diagnostic[];
      }

      return yield* Effect.fail(error);
    }

    return [
      ...diagnostics,
      ...collectEvaluatedFindings(evaluated.success, doc, uri, raw),
    ] satisfies readonly Diagnostic[];
  });

/** Lints a Vega-Lite JSON specification offline using Spectral rules and native Vega evaluation. */
export const lintVegaLiteSpec = (source: string, uri: string) =>
  Effect.gen(function* lintSpec() {
    const doc = createDocument(source, uri);
    const results = yield* runSpectral(doc, liteChecks);

    const diagnostics = results
      .filter(
        (result) =>
          (result.code !== "chart/no-dual-y-axis" ||
            hasDualYAxis(doc, result.path)) &&
          (result.code !== "color/no-rainbow-palette" ||
            isVegaLiteSchemePath(result.path))
      )
      .map((result) => mapSpectralResult(result, uri));

    const evaluated = yield* Effect.result(evaluateVegaSpec(source));

    return yield* combineEvaluation(
      diagnostics,
      evaluated,
      doc,
      uri,
      false,
      false
    );
  });

/** Validates raw Vega 5/6 JSON against the bundled Vega 6 schema, then evaluates offline.
 * Incompatible v5 constructs and blocked data produce advisory cantTell results.
 * Guarded transforms and interpreted expressions still run synchronously. Apply external
 * CPU and memory limits when evaluating hostile input.
 */
export const lintVegaSpec = (source: string, uri: string) =>
  Effect.gen(function* lintRaw() {
    const { spec, legacy } = yield* prepareVegaSource(source);
    const doc = createDocument(source, uri);
    const validation = yield* runSpectral(doc, vegaValidation);

    if (validation.length > 0) {
      if (legacy) {
        return [incompleteSpecDiagnostic(uri, LEGACY_MESSAGE)];
      }

      return yield* new SpecLintError({
        cause: "Invalid Vega specification",
        stage: "spectral",
      });
    }

    const results = yield* runSpectral(doc, vegaChecks);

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

    return yield* combineEvaluation(
      diagnostics,
      evaluated,
      doc,
      uri,
      true,
      legacy
    );
  });
