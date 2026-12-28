import type {
  RuleDefinition,
  RulesetDefinition,
} from "@stoplight/spectral-core";
import { pattern, schema } from "@stoplight/spectral-functions";
import { Predicate } from "effect";
import vegaSchema from "vega/vega-schema.json" with { type: "json" };

import { ordinalPalette, opposingAxes } from "./raw-rules.ts";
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

const isRuleDefinition = (value: unknown): value is RuleDefinition =>
  Predicate.isObject(value) && "given" in value;

// Gap: Spectral's RuleDefinition requires a `then` key, which unicorn/no-thenable rejects on TS object literals.
const defineSpectralRule = (
  config: Omit<RuleDefinition, "then">,
  assertion: RuleDefinition["then"]
) => {
  const entries = new Map<string, unknown>(Object.entries(config));
  entries.set("then", assertion);
  const built = Object.fromEntries(entries);

  if (!isRuleDefinition(built)) {
    throw new TypeError("Invalid Spectral rule definition");
  }

  return built;
};

/** Native typed Spectral ruleset for static Vega-Lite figure checks. */
export const XVX_SPECTRAL_RULESET = {
  rules: {
    "chart/no-dual-y-axis": defineSpectralRule(
      {
        description:
          "Independent dual y-axes distort slope and magnitude comparisons across overlaid series.",
        given: VIEW_CONTAINERS,
        message: "{{error}}",
        resolved: false,
        severity: "warn",
      },
      { function: dualYAxisFunction }
    ),
    "color/no-rainbow-palette": defineSpectralRule(
      {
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
      },
      {
        function: pattern,
        functionOptions: { notMatch: "/^(rainbow|sinebow|turbo|jet)$/i" },
      }
    ),
    "color/palette-cvd-distinguishable": defineSpectralRule(
      {
        description:
          "Explicit categorical color ranges should stay separable under color-vision deficiencies.",
        given: ["$..encoding.color", "$..encoding.fill"],
        message: "{{error}}",
        resolved: false,
        severity: "warn",
      },
      { function: paletteCvdFunction }
    ),
    "multiples/consistent-facet-scales": defineSpectralRule(
      {
        description:
          "Small multiples should share quantitative scales unless differing units are intentional.",
        given: VIEW_CONTAINERS,
        message: "{{error}}",
        resolved: false,
        severity: "warn",
      },
      { function: facetScalesFunction }
    ),
  },
} satisfies RulesetDefinition;

/** Uses Vega's bundled draft-07 schema without resolving input references. */
export const VEGA_VALIDATION = {
  rules: {
    "vega-schema": defineSpectralRule(
      {
        given: "$",
        resolved: false,
        severity: "error",
        message: "Invalid Vega specification.",
      },
      { function: schema, functionOptions: { schema: vegaSchema } }
    ),
  },
} satisfies RulesetDefinition;

/** Static Vega checks run against the original source for exact Spectral locations. */
export const VEGA_RULESET: RulesetDefinition = {
  rules: {
    "chart/no-dual-y-axis": defineSpectralRule(
      {
        given: ["$", "$..marks[*]"],
        resolved: false,
        severity: "warn",
        message: "{{error}}",
      },
      { function: opposingAxes }
    ),
    "color/no-rainbow-palette": {
      ...XVX_SPECTRAL_RULESET.rules["color/no-rainbow-palette"],
      given: [
        "$..scales[*].range.scheme",
        "$..scales[*].range.scheme.name",
        "$..config.range..scheme",
        "$..config.range..scheme.name",
      ],
    },
    "color/palette-cvd-distinguishable": defineSpectralRule(
      {
        given: "$..scales[*]",
        resolved: false,
        severity: "warn",
        message: "{{error}}",
      },
      { function: ordinalPalette }
    ),
  },
} satisfies RulesetDefinition;
