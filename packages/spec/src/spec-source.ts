import { decodeLenientResult } from "@xvx/core";
import { Effect, Predicate, Result, Schema } from "effect";
import type { Spec } from "vega";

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

      return { spec, legacy: version === "5" };
    },
  });
