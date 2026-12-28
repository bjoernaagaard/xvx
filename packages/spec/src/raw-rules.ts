import { createRulesetFunction } from "@stoplight/spectral-core";
import { Predicate } from "effect";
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

/** Requires opposing labeled axes each used by a separate field-driven series in this scope. */
export const opposingAxes = createRulesetFunction<Scope, null>(
  {
    input: {
      type: "object",
      required: ["marks", "axes", "scales"],
      properties: {
        marks: { type: "array", minItems: 2 },
        scales: { type: "array", minItems: 2 },
        axes: { type: "array", minItems: 2 },
      },
    },
    options: null,
  },
  ({ marks, axes, scales }, _, { path }) => {
    if (!isGroupPath(path)) {
      return [];
    }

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
        (scales ?? []).some(
          (scale) =>
            scale.name === axis.scale &&
            QUANTITATIVE.has(scale.type ?? "linear")
        )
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
