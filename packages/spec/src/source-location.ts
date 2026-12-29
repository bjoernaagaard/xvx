import { createRulesetFunction, Document } from "@stoplight/spectral-core";
import type { JsonParserResult } from "@stoplight/spectral-parsers";
import type { DiagnosticLocation } from "@xvx/core";
import { Predicate } from "effect";
import type { Schema } from "effect";
import { varName } from "vega-lite";

import { hasActiveYAxis, isVegaLiteViewPath } from "./spectral-functions.ts";

type SourcePath = readonly (number | string)[];

/** Keeps the view index scoped to the Spectral document, including concurrent notebook outputs. */
export class FigureDocument extends Document<
  unknown,
  JsonParserResult<unknown>
> {
  readonly viewNames = new Map<string, string>();
  readonly units: SourcePath[] = [];
  readonly yAxes = new Map<string, boolean>();
}

/** Index only the composition nodes selected by Spectral, without walking data or metadata. */
export const indexSourceView = createRulesetFunction<
  {
    readonly name?: unknown;
    readonly mark?: unknown;
    readonly encoding?: { readonly y?: Schema.Json };
  },
  null
>(
  { input: { type: "object" }, options: null },
  (view, _opts, { document, path }) => {
    if (!(document instanceof FigureDocument) || !isVegaLiteViewPath(path)) {
      return;
    }

    if (Predicate.isString(view.name)) {
      document.viewNames.set(path.join("."), view.name);
    }

    if (view.encoding?.y !== undefined) {
      document.yAxes.set(path.join("."), hasActiveYAxis(view.encoding.y));
    }

    if (view.mark !== undefined) {
      document.units.push(path);
    }
  }
);

const viewPrefixes = (path: SourcePath) => {
  const prefixes: SourcePath[] = [[]];

  for (const [index, segment] of path.entries()) {
    if (segment === "spec" || Predicate.isNumber(segment)) {
      prefixes.push(path.slice(0, index + 1));
    }
  }

  return prefixes;
};

/** Count direct layer children with an active y axis, including inherited encodings. */
export const hasDualYAxis = (doc: FigureDocument, resolution: SourcePath) => {
  const view = resolution.slice(0, -3);
  const layers = new Set<number | string>();

  for (const unit of doc.units) {
    const index = unit[view.length + 1];

    if (
      index === undefined ||
      unit[view.length] !== "layer" ||
      !view.every((key, i) => String(unit[i]) === String(key))
    ) {
      continue;
    }

    const inherited = viewPrefixes(unit).findLast((prefix) =>
      doc.yAxes.has(prefix.join("."))
    );

    if (
      inherited !== undefined &&
      doc.yAxes.get(inherited.join(".")) === true
    ) {
      layers.add(index);
    }
  }

  return layers.size >= 2;
};

// Gap: Vega-Lite's model uses explicit view names in place of generated names; mark names alone cannot be decoded into paths. https://github.com/vega/vega-lite/blob/main/src/compile/model.ts
const matchesMark = (
  doc: FigureDocument,
  path: SourcePath,
  markName: string
) => {
  let name = doc.viewNames.get("") ?? "";
  let repeatPrefix: string | undefined;

  for (const prefix of viewPrefixes(path).slice(1)) {
    const explicit = doc.viewNames.get(prefix.join("."));
    const index = prefix.at(-1);

    if (
      index === "spec" &&
      doc.getRangeForJsonPath([...prefix.slice(0, -1), "repeat"], false)
    ) {
      repeatPrefix =
        explicit === undefined ? "child__" : `${varName(explicit)}_child__`;
      name = "";
    } else if (explicit === undefined) {
      const token =
        index === "spec"
          ? "child"
          : `${prefix.at(-2) === "layer" ? "layer" : "concat"}_${index}`;

      name = varName(name ? `${name}_${token}` : token);
    } else {
      name = explicit;
      repeatPrefix = undefined;
    }
  }

  const faceted = ["column", "row", "facet"].some(
    (channel) =>
      doc.getRangeForJsonPath([...path, "encoding", channel], false) !==
      undefined
  );

  const suffix = faceted ? "child_marks" : "marks";
  const expected = name ? varName(`${name}_${suffix}`) : suffix;

  return repeatPrefix === undefined
    ? markName === expected
    : markName.startsWith(repeatPrefix) && markName.endsWith(`_${expected}`);
};

/** Ask Spectral for an exact range; never claim an unresolved candidate as a source path. */
export const locateSource = (
  doc: FigureDocument,
  uri: string,
  candidates: readonly (SourcePath | undefined)[]
) => {
  for (const path of candidates) {
    if (path === undefined || path.length === 0) {
      continue;
    }

    const range = doc.getRangeForJsonPath([...path], false);

    if (range !== undefined) {
      return {
        column: range.start.character + 1,
        line: range.start.line + 1,
        path: path.join("."),
        uri,
      } satisfies DiagnosticLocation;
    }
  }

  return { uri } satisfies DiagnosticLocation;
};

/** Prefer the authored unit over inherited encodings. Ambiguous compiler names stay file-level. */
export const locateVegaLite = (
  doc: FigureDocument,
  uri: string,
  compiledName: string | undefined,
  candidates: readonly SourcePath[]
) => {
  const matches = doc.units.filter(
    (path) => compiledName !== undefined && matchesMark(doc, path, compiledName)
  );

  const [unit] = matches;

  if (unit === undefined || matches.length !== 1) {
    return { uri } satisfies DiagnosticLocation;
  }

  const paths = viewPrefixes(unit)
    .toReversed()
    .flatMap((prefix) =>
      candidates.map((candidate) => [...prefix, ...candidate])
    );

  return locateSource(doc, uri, [...paths, unit]);
};
