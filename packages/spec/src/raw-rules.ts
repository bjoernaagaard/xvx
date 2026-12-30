import type { Document } from "@stoplight/spectral-core";
import { createRulesetFunction } from "@stoplight/spectral-core";
import { Predicate, Schema } from "effect";
import { field } from "vega";
import type { Scope } from "vega";

import { scaleTypeSchema } from "./dataset-lineage.ts";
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

const scopedScales = (
  document: Pick<Document, "data">,
  path: readonly (string | number)[]
) => {
  const scales = new Map<string, string>();

  for (let depth = 0; depth <= path.length; depth += 2) {
    const local = field([...path.slice(0, depth), "scales"].join("."))(
      document.data
    );

    if (Schema.is(Schema.Array(scaleTypeSchema))(local)) {
      for (const scale of local) {
        scales.set(scale.name, scale.type ?? "linear");
      }
    }
  }

  return scales;
};

/** Requires opposing labeled axes each used by a separate field-driven series in this scope. */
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
  ({ marks, axes }, _, { path, document }) => {
    if (!isGroupPath(path)) {
      return [];
    }

    const scales = scopedScales(document, path);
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

    const visible = axes?.filter(
      (axis) =>
        axis.labels !== false &&
        used.has(axis.scale) &&
        QUANTITATIVE.has(scales.get(axis.scale) ?? "")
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
