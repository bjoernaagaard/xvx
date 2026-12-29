import type {
  RuleDefinition,
  RulesetDefinition,
} from "@stoplight/spectral-core";
import { pattern, schema } from "@stoplight/spectral-functions";
import { Record } from "effect";
import vegaSchema from "vega/vega-schema.json" with { type: "json" };

import { ordinalPalette, opposingAxes } from "./raw-rules.ts";
import { indexSourceView } from "./source-location.ts";
import {
  dualYAxisFunction,
  facetScalesFunction,
  paletteCvdFunction,
} from "./spectral-functions.ts";

const VIEW_CONTAINERS = [
  "$",
  "$..layer[*]",
  "$..hconcat[*]",
  "$..vconcat[*]",
  "$..concat[*]",
  "$..spec",
];

const noRainbowPalette = {
  description:
    "Rainbow and jet color scales introduce false perceptual boundaries.",
  given: [
    "$..encoding..scale.scheme",
    "$..encoding..scale.scheme.name",
    "$..config..scheme",
    "$..config..scheme.name",
  ],
  message:
    "Avoid rainbow/jet scheme '{{value}}'; use a perceptually uniform scale (e.g., viridis, cividis, or ColorBrewer sequential/diverging).",
  resolved: false,
  severity: "warn",
  ...Record.singleton("then", {
    function: pattern,
    functionOptions: { notMatch: "/^(rainbow|sinebow|turbo|jet)$/i" },
  }),
} satisfies RuleDefinition;

/** Native typed Spectral ruleset for static Vega-Lite figure checks. */
export const XVX_SPECTRAL_RULESET: RulesetDefinition = {
  rules: {
    "chart/no-dual-y-axis": {
      description:
        "Independent dual y-axes distort slope and magnitude comparisons across overlaid series.",
      given: VIEW_CONTAINERS,
      message: "{{error}}",
      resolved: false,
      severity: "warn",
      ...Record.singleton("then", [
        { function: indexSourceView },
        { function: dualYAxisFunction },
      ]),
    },
    "color/no-rainbow-palette": noRainbowPalette,
    "color/palette-cvd-distinguishable": {
      description:
        "Explicit categorical color ranges should stay separable under color-vision deficiencies.",
      given: ["$..encoding.color", "$..encoding.fill", "$..encoding.stroke"],
      message: "{{error}}",
      resolved: false,
      severity: "warn",
      ...Record.singleton("then", { function: paletteCvdFunction }),
    },
    "multiples/consistent-facet-scales": {
      description:
        "Small multiples should share quantitative scales unless differing units are intentional.",
      given: VIEW_CONTAINERS,
      message: "{{error}}",
      resolved: false,
      severity: "warn",
      ...Record.singleton("then", { function: facetScalesFunction }),
    },
  },
};

/** Uses Vega's bundled draft-07 schema without resolving input references. */
export const VEGA_VALIDATION: RulesetDefinition = {
  rules: {
    // Gap: Vega's schema types config as a bare object. https://github.com/vega/vega/blob/main/packages/vega-schema/src/schema.js
    "vega-config-scheme": {
      given: "$.config.range.*.scheme",
      resolved: false,
      severity: "error",
      message: "Invalid Vega color scheme.",
      ...Record.singleton("then", {
        function: schema,
        functionOptions: {
          schema: { not: { type: "object", required: ["name"] } },
        },
      }),
    },
    "vega-schema": {
      given: "$",
      resolved: false,
      severity: "error",
      message: "Invalid Vega specification.",
      ...Record.singleton("then", {
        function: schema,
        functionOptions: { schema: vegaSchema },
      }),
    },
  },
};

/** Static Vega checks run against the original source for exact Spectral locations. */
export const VEGA_RULESET: RulesetDefinition = {
  rules: {
    "chart/no-dual-y-axis": {
      given: ["$", "$..marks[*]"],
      resolved: false,
      severity: "warn",
      message: "{{error}}",
      ...Record.singleton("then", { function: opposingAxes }),
    },
    "color/no-rainbow-palette": {
      ...noRainbowPalette,
      given: ["$..scales[*].range.scheme", "$..config.range..scheme"],
    },
    "color/palette-cvd-distinguishable": {
      given: "$..scales[*]",
      resolved: false,
      severity: "warn",
      message: "{{error}}",
      ...Record.singleton("then", { function: ordinalPalette }),
    },
  },
};
