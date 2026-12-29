import { createRulesetFunction } from "@stoplight/spectral-core";
import type { IFunctionResult } from "@stoplight/spectral-core";
import { findIndistinguishablePalettePairs } from "@xvx/core";
import { Schema } from "effect";

const INDEX_SEGMENT = /^\d+$/u;
const ARRAY_COMPOSITORS = new Set(["concat", "hconcat", "layer", "vconcat"]);

const yChannelSchema = Schema.Struct({
  aggregate: Schema.optional(Schema.Json),
  axis: Schema.optional(Schema.Json),
  datum: Schema.optional(Schema.Json),
  field: Schema.optional(Schema.Json),
  value: Schema.optional(Schema.Json),
});

const layerNodeSchema = Schema.Struct({
  encoding: Schema.optional(
    Schema.Struct({
      y: Schema.optional(Schema.Json),
    })
  ),
  layer: Schema.optional(Schema.Array(Schema.Json)),
});

/** Returns whether a JSON path walks only Vega-Lite view composition nodes from the root. */
export const isVegaLiteViewPath = (path: readonly (string | number)[]) => {
  let index = 0;

  while (index < path.length) {
    const key = String(path[index]);

    if (key === "spec") {
      index += 1;
      continue;
    }

    if (ARRAY_COMPOSITORS.has(key) && index + 1 < path.length) {
      if (!INDEX_SEGMENT.test(String(path[index + 1]))) {
        return false;
      }

      index += 2;
      continue;
    }

    return false;
  }

  return true;
};

/** Returns whether a rainbow scheme path sits inside real Vega-Lite config or view encodings, not inert data/metadata. */
export const isVegaLiteSchemePath = (path: readonly (string | number)[]) => {
  if (path[0] === "config") {
    return true;
  }

  const encodingIndex = path.indexOf("encoding");

  return (
    encodingIndex !== -1 && isVegaLiteViewPath(path.slice(0, encodingIndex))
  );
};

interface ColorEncodingInput {
  readonly scale?: {
    readonly range?: readonly string[];
  };
  readonly type?: string;
}

interface DualYInput {
  readonly encoding?: {
    readonly y?: Schema.Json;
  };
  readonly layer?: readonly Schema.Json[];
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

const hasActiveYAxis = (encoding: Schema.Json | undefined) => {
  if (!Schema.is(yChannelSchema)(encoding)) {
    return false;
  }

  if (encoding.axis === null || encoding.axis === false) {
    return false;
  }

  return (
    encoding.field !== undefined ||
    encoding.aggregate !== undefined ||
    encoding.datum !== undefined ||
    encoding.value !== undefined
  );
};

const layerHasVisibleY = (
  layer: Schema.Json,
  inheritedY: Schema.Json | undefined
) => {
  const stack: {
    readonly inherited: Schema.Json | undefined;
    readonly node: Schema.Json;
  }[] = [{ inherited: inheritedY, node: layer }];

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined || !Schema.is(layerNodeSchema)(current.node)) {
      continue;
    }

    const ownY =
      current.node.encoding !== undefined && "y" in current.node.encoding
        ? current.node.encoding.y
        : current.inherited;

    if (current.node.layer !== undefined) {
      for (const child of current.node.layer) {
        stack.push({ inherited: ownY, node: child });
      }
    } else if (hasActiveYAxis(ownY)) {
      return true;
    }
  }

  return false;
};

/** Spectral function checking discrete color, fill, or stroke ranges for CVD indistinguishability. */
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
  (targetVal, _opts, context) => {
    if (
      !isVegaLiteViewPath(context.path.slice(0, -2)) ||
      targetVal.type === "quantitative" ||
      targetVal.type === "temporal" ||
      targetVal.scale?.range === undefined
    ) {
      return [];
    }

    return checkPalette(targetVal.scale.range);
  }
);

/** Spectral function flagging layered specs that resolve independent dual y-axes across two or more y-encoded layers. */
export const dualYAxisFunction = createRulesetFunction<DualYInput, null>(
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
  (targetVal, _opts, context) => {
    if (!isVegaLiteViewPath(context.path)) {
      return [];
    }

    const inheritedY = targetVal.encoding?.y;

    const layersWithY = (targetVal.layer ?? []).filter((child) =>
      layerHasVisibleY(child, inheritedY)
    ).length;

    if (layersWithY < 2) {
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
    if (!isVegaLiteViewPath(context.path)) {
      return [];
    }

    const isSmallMultiple =
      targetVal.facet !== undefined ||
      targetVal.repeat !== undefined ||
      targetVal.encoding?.facet !== undefined ||
      targetVal.encoding?.row !== undefined ||
      targetVal.encoding?.column !== undefined;

    if (!isSmallMultiple) {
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
