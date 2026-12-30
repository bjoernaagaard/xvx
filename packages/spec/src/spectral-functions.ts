import { createRulesetFunction } from "@stoplight/spectral-core";
import type {
  IFunctionResult,
  RulesetFunction,
} from "@stoplight/spectral-core";
import { findIndistinguishablePalettePairs } from "@xvx/core";
import { Array, Predicate, Schema } from "effect";

interface ColorEncodingInput {
  readonly scale?: {
    readonly range?: readonly string[];
  };
  readonly type?: string;
}

interface DualYInput {
  readonly layer?: readonly unknown[];
  readonly resolve?: {
    readonly scale?: {
      readonly y?: string;
    };
  };
}

interface FacetScalesInput {
  readonly encoding?: {
    readonly column?: unknown;
    readonly facet?: unknown;
    readonly row?: unknown;
  };
  readonly facet?: unknown;
  readonly repeat?: unknown;
  readonly resolve?: {
    readonly scale?: {
      readonly x?: string;
      readonly y?: string;
    };
  };
}

/** Bounds pairwise comparisons for untrusted categorical palettes. */
export const checkPalette = (range: readonly string[]) => {
  if (range.length > 128) {
    return [{ message: "Palette exceeds the offline comparison limit." }];
  }

  const [first] = findIndistinguishablePalettePairs(range);

  if (first === undefined) {
    return [];
  }

  return [
    {
      message: `Palette colors ${first.colorA} and ${first.colorB} are hard to distinguish under ${first.deficiency} (deltaE2000=${first.deltaE2000.toFixed(1)}).`,
    },
  ] satisfies IFunctionResult[];
};

const VIEW_ARRAYS = ["layer", "hconcat", "vconcat", "concat"];

/** Spectral targets for the root and composed Vega-Lite views. */
export const VIEW_CONTAINERS = [
  "$",
  "$..spec",
  ...VIEW_ARRAYS.map((key) => `$..${key}[*]`),
];

/** Excludes lookalike views nested inside data or metadata. */
export const isViewPath = (path: readonly (string | number)[]) =>
  path.every(
    (key) =>
      key === "spec" ||
      VIEW_ARRAYS.includes(String(key)) ||
      /^\d+$/u.test(String(key))
  );

/** Checks discrete color, fill, and stroke ranges for CVD indistinguishability. */
export const paletteCvdFunction = createRulesetFunction<
  ColorEncodingInput,
  null
>(
  {
    input: {
      properties: {
        scale: {
          properties: {
            range: {
              items: { type: "string" },
              minItems: 2,
              type: "array",
            },
          },
          required: ["range"],
          type: "object",
        },
        type: { type: "string" },
      },
      required: ["scale"],
      type: "object",
    },
    options: null,
  },
  (targetVal, _opts, { path }) => {
    if (
      !isViewPath(path.slice(0, -2)) ||
      targetVal.type === "quantitative" ||
      targetVal.type === "temporal" ||
      targetVal.scale?.range === undefined
    ) {
      return [];
    }

    return checkPalette(targetVal.scale.range);
  }
);

const independentY = createRulesetFunction<DualYInput, null>(
  {
    input: {
      properties: {
        layer: { minItems: 2, type: "array" },
        resolve: {
          properties: {
            scale: {
              properties: { y: { const: "independent" } },
              required: ["y"],
              type: "object",
            },
          },
          required: ["scale"],
          type: "object",
        },
      },
      required: ["layer", "resolve"],
      type: "object",
    },
    options: null,
  },
  (_targetVal, _opts, context) => {
    if (!isViewPath(context.path)) {
      return [];
    }

    return [
      {
        message:
          "Layered chart resolves independent dual y-axes ('resolve.scale.y: independent').",
        path: [...context.path, "resolve", "scale", "y"],
      },
    ] satisfies IFunctionResult[];
  }
);

const hasY = Schema.is(
  Schema.Struct({
    encoding: Schema.Struct({
      y: Schema.Record(Schema.String, Schema.Unknown),
    }),
  })
);

/** Checks independent resolution only for layers with enabled y axes. */
export const dualYAxisFunction: RulesetFunction<DualYInput, null> = async (
  view,
  options,
  context
) => {
  if (!Array.isArray(view?.layer)) {
    return [];
  }

  const axes = view.layer
    .filter(hasY)
    .filter(
      ({ encoding: { y } }) =>
        (Predicate.isString(y["field"]) || y["aggregate"] === "count") &&
        y["axis"] !== false &&
        y["axis"] !== null &&
        y["scale"] !== null
    );

  return axes.length >= 2 ? await independentY(view, options, context) : [];
};

/** Spectral function flagging faceted or repeated small multiples with independent scales. */
export const facetScalesFunction = createRulesetFunction<
  FacetScalesInput,
  null
>(
  {
    input: {
      properties: {
        resolve: {
          properties: {
            scale: { type: "object" },
          },
          required: ["scale"],
          type: "object",
        },
      },
      required: ["resolve"],
      type: "object",
    },
    options: null,
  },
  (targetVal, _opts, context) => {
    const isSmallMultiple =
      targetVal.facet !== undefined ||
      targetVal.repeat !== undefined ||
      targetVal.encoding?.facet !== undefined ||
      targetVal.encoding?.row !== undefined ||
      targetVal.encoding?.column !== undefined;

    if (!isSmallMultiple || !isViewPath(context.path)) {
      return [];
    }

    const results: IFunctionResult[] = [];

    if (targetVal.resolve?.scale?.x === "independent") {
      results.push({
        message:
          "Faceted or repeated small multiples use independent x-axis scaling.",
        path: [...context.path, "resolve", "scale", "x"],
      });
    }

    if (targetVal.resolve?.scale?.y === "independent") {
      results.push({
        message:
          "Faceted or repeated small multiples use independent y-axis scaling.",
        path: [...context.path, "resolve", "scale", "y"],
      });
    }

    return results;
  }
);
