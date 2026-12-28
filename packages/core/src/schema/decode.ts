import { Effect, flow, Predicate, Result, Schema, SchemaIssue } from "effect";
import type { SchemaAST } from "effect";

import { SchemaDecodeError } from "./schema-decode-error.ts";

const STRICT: SchemaAST.ParseOptions = { onExcessProperty: "error" };

const formatStandardIssues = SchemaIssue.makeFormatterStandardSchemaV1({
  leafHook: (issue) => issue._tag,
});

const formatPathSegment = (
  segment: PropertyKey | { readonly key: PropertyKey }
) => {
  if (Predicate.isObject(segment)) {
    return String(segment.key);
  }

  return String(segment);
};

const formatIssueMessages = (issue: SchemaIssue.Issue) => {
  const { issues } = formatStandardIssues(issue);

  if (issues.length === 0) {
    return ["InvalidValue"];
  }

  return issues.map((entry) => {
    const pathText =
      entry.path === undefined || entry.path.length === 0
        ? ""
        : `${entry.path.map(formatPathSegment).join(".")}: `;

    return `${pathText}${entry.message}`;
  });
};

const makeDecoder =
  (options?: SchemaAST.ParseOptions) =>
  <S extends Schema.ConstraintDecoder<unknown>>(boundary: string, schema: S) =>
    flow(
      Schema.decodeUnknownResult(schema, options),
      Result.mapError(
        ({ issue }) =>
          new SchemaDecodeError({
            boundary,
            issues: formatIssueMessages(issue).join("; "),
          })
      )
    );

/** Rejects unknown keys at every depth. */
export const decodeStrictResult = makeDecoder(STRICT);

/** Drops unknown keys while validating known fields. */
export const decodeLenientResult = makeDecoder();

/** Effect form of `decodeStrictResult`. */
export const decodeStrict = <S extends Schema.ConstraintDecoder<unknown>>(
  boundary: string,
  schema: S
) => flow(decodeStrictResult(boundary, schema), Effect.fromResult);

/** Effect form of `decodeLenientResult`. */
export const decodeLenient = <S extends Schema.ConstraintDecoder<unknown>>(
  boundary: string,
  schema: S
) => flow(decodeLenientResult(boundary, schema), Effect.fromResult);
