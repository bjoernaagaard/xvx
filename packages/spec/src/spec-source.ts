import { decodeLenientResult } from "@xvx/core";
import { Effect, Predicate, Result, Schema } from "effect";
import type { Scope, Spec } from "vega";

import type { scaleTypeSchema } from "./dataset-lineage.ts";
import { SpecLintError } from "./spec-error.ts";

const RAW =
  /^https?:\/\/vega\.github\.io\/schema\/vega\/v(?<major>[56])(?:\.\d+){0,2}\.json$/u;

const LITE =
  /^https?:\/\/vega\.github\.io\/schema\/vega-lite\/v\d+(?:\.\d+){0,2}\.json$/u;

const decodeHeader = decodeLenientResult(
  "spec.header",
  Schema.fromJsonString(Schema.Struct({ $schema: Schema.String }))
);

/** Recognizes explicit schema URLs only. Use file or MIME dispatch for schema-less sources. */
export const detectSpecKind = (source: string) => {
  const result = decodeHeader(source);

  if (Result.isFailure(result)) {
    return null;
  }

  const { $schema } = result.success;

  if (RAW.test($schema)) {
    return "vega";
  }

  return LITE.test($schema) ? "vega-lite" : null;
};

const normalizeRange = (range: (typeof scaleTypeSchema.Type)["range"]) => {
  if (Predicate.isObject(range) && "scheme" in range) {
    const { scheme } = range;

    if (
      Predicate.isObject(scheme) &&
      "name" in scheme &&
      Predicate.isString(scheme["name"]) &&
      Object.keys(scheme).length === 1
    ) {
      range["scheme"] = scheme["name"];
    }
  }
};

// Gap: Vega accepts only a string for a named scheme. Preserve the document for Spectral locations.
const normalizeNamedSchemes = (scope: Scope) => {
  if (Array.isArray(scope.scales)) {
    for (const scale of scope.scales) {
      const range =
        Predicate.isObject(scale) && "range" in scale ? scale.range : undefined;

      normalizeRange(range);
    }
  }

  if (Array.isArray(scope.marks)) {
    for (const mark of scope.marks) {
      if (mark?.type === "group") {
        normalizeNamedSchemes(mark);
      }
    }
  }
};

const decodeObject = decodeLenientResult(
  "vega.raw",
  Schema.fromJsonString(
    Schema.declare(
      (value: unknown): value is Spec =>
        Predicate.isObject(value) && !Array.isArray(value)
    )
  )
);

/** Prepares a fresh JSON object for mandatory Spectral schema validation before Vega parsing. */
export const prepareVegaSource = (source: string) =>
  Effect.try({
    catch: () =>
      new SpecLintError({
        cause: "Invalid Vega JSON or schema version",
        stage: "compile",
      }),
    try: () => {
      const spec = Result.getOrThrow(decodeObject(source));

      const version =
        spec.$schema === undefined ? "6" : RAW.exec(spec.$schema)?.[1];

      if (
        version === undefined ||
        "mark" in spec ||
        "encoding" in spec ||
        "layer" in spec
      ) {
        throw new TypeError("Expected a Vega specification");
      }

      normalizeNamedSchemes(spec);

      for (const range of Object.values(spec.config?.range ?? {})) {
        normalizeRange(range);
      }

      return {
        spec,
        validationSource: JSON.stringify(spec),
        legacy: version === "5",
      };
    },
  });
