import { createRulesetFunction } from "@stoplight/spectral-core";
import { Predicate, Schema } from "effect";
import type { Scope } from "vega";

import { checkPalette } from "./spectral-functions.ts";

/** Limits raw rules to group scopes, excluding lookalike keys in data and metadata. */
export const isGroupPath = (path: readonly (string | number)[]) =>
  path.length % 2 === 0 &&
  path.every((key, index) =>
    index % 2 === 0 ? key === "marks" : /^\d+$/u.test(String(key))
  );

/** Checks explicit discrete Vega palettes with the same CVD thresholds as Vega-Lite. */
export const ordinalPalette = createRulesetFunction<{ range: string[] }, null>(
  {
    input: {
      properties: {
        range: { type: "array", minItems: 2, items: { type: "string" } },
        type: { const: "ordinal" },
      },
      required: ["range", "type"],
      type: "object",
    },
    options: null,
  },
  ({ range }, _, { path }) =>
    isGroupPath(path.slice(0, -2)) ? checkPalette(range) : []
);

const QUANTITATIVE = new Set(["linear", "pow", "sqrt", "symlog", "log"]);

const scaleEntrySchema = Schema.Struct({
  name: Schema.String,
  type: Schema.optional(Schema.String),
});

const scopeNodeSchema = Schema.Struct({
  marks: Schema.optional(Schema.Array(Schema.Json)),
  scales: Schema.optional(Schema.Array(Schema.Json)),
});

const recordNodeScales = (
  node: Schema.Json,
  scaleTypes: Map<string, string>
) => {
  if (!Schema.is(scopeNodeSchema)(node) || node.scales === undefined) {
    return;
  }

  for (const entry of node.scales) {
    if (Schema.is(scaleEntrySchema)(entry)) {
      scaleTypes.set(entry.name, entry.type ?? "linear");
    }
  }
};

const collectVisibleScales = (
  root: Schema.Json,
  path: readonly (string | number)[]
) => {
  const scaleTypes = new Map<string, string>();
  let current: Schema.Json | undefined = root;

  recordNodeScales(current, scaleTypes);

  for (let index = 0; index < path.length; index += 2) {
    if (
      current === undefined ||
      !Schema.is(scopeNodeSchema)(current) ||
      current.marks === undefined
    ) {
      break;
    }

    current = current.marks[Number(path[index + 1])];

    if (current !== undefined) {
      recordNodeScales(current, scaleTypes);
    }
  }

  return scaleTypes;
};

const collectUsedYScales = (marks: Scope["marks"]) => {
  const used = new Set<string>();

  for (const mark of marks ?? []) {
    if (
      mark.from?.data === undefined ||
      !["line", "area", "rect", "symbol", "trail"].includes(mark.type)
    ) {
      continue;
    }

    const y = mark.encode?.update?.y ?? mark.encode?.enter?.y;

    if (
      y &&
      "scale" in y &&
      Predicate.isString(y.scale) &&
      "field" in y &&
      Predicate.isString(y.field)
    ) {
      used.add(y.scale);
    }
  }

  return used;
};

/** Requires opposing labeled axes each used by a separate field-driven series in this scope, including inherited ancestor scales. */
export const opposingAxes = createRulesetFunction<Scope, null>(
  {
    input: {
      type: "object",
      required: ["marks", "axes"],
      properties: {
        marks: { type: "array", minItems: 2 },
        axes: { type: "array", minItems: 2 },
      },
    },
    options: null,
  },
  ({ marks, axes }, _, { document, path }) => {
    if (!isGroupPath(path)) {
      return [];
    }

    const rootData = Schema.is(Schema.Json)(document.data)
      ? document.data
      : null;

    const scaleTypes = collectVisibleScales(rootData, path);
    const used = collectUsedYScales(marks);

    const visible = axes?.filter(
      (axis) =>
        axis.labels !== false &&
        used.has(axis.scale) &&
        QUANTITATIVE.has(scaleTypes.get(axis.scale) ?? "")
    );

    const right = visible?.find(
      (axis) =>
        axis.orient === "right" &&
        visible.some(
          (other) => other.orient === "left" && other.scale !== axis.scale
        )
    );

    return right
      ? [
          {
            message:
              "Overlaid series use independent quantitative scales on opposite y-axes.",
            path: [...path, "axes"],
          },
        ]
      : [];
  }
);
