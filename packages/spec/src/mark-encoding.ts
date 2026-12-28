import { isTransparentColor } from "@xvx/core";
import { Schema, Predicate } from "effect";
import { array } from "vega";
import type { Scene } from "vega";

export const endpointObjectSchema = Schema.Struct({
  field: Schema.optional(
    Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.Unknown)])
  ),
  group: Schema.optional(Schema.String),
  scale: Schema.optional(Schema.String),
  signal: Schema.optional(Schema.String),
  test: Schema.optional(Schema.String),
  value: Schema.optional(Schema.Unknown),
});

const productionRuleSchema = Schema.Union([
  endpointObjectSchema,
  Schema.Array(endpointObjectSchema),
]);

export const channelsSchema = Schema.Struct({
  height: Schema.optional(productionRuleSchema),
  width: Schema.optional(productionRuleSchema),
  fill: Schema.optional(productionRuleSchema),
  fillOpacity: Schema.optional(productionRuleSchema),
  opacity: Schema.optional(productionRuleSchema),
  stroke: Schema.optional(productionRuleSchema),
  x: Schema.optional(productionRuleSchema),
  x2: Schema.optional(productionRuleSchema),
  y: Schema.optional(productionRuleSchema),
  y2: Schema.optional(productionRuleSchema),
  startAngle: Schema.optional(productionRuleSchema),
  endAngle: Schema.optional(productionRuleSchema),
});

export type EndpointObject = typeof endpointObjectSchema.Type;

export type ProductionRule = typeof productionRuleSchema.Type;

const hasDataEncoding = (rules: readonly EndpointObject[]) =>
  rules.some(
    (entry) =>
      entry.scale !== undefined ||
      entry.field !== undefined ||
      entry.test !== undefined
  );

const isTransparentFillRule = (entry: EndpointObject) =>
  !hasDataEncoding([entry]) &&
  (entry.value === null ||
    (Predicate.isString(entry.value) && isTransparentColor(entry.value)));

const isTransparentFill = (
  fillRules: readonly EndpointObject[],
  fillOpacityRules: readonly EndpointObject[],
  strokeRules: readonly EndpointObject[]
) => {
  if (fillRules.length > 0 && fillRules.every(isTransparentFillRule)) {
    return true;
  }

  if (fillRules.length === 0 && strokeRules.length > 0) {
    return true;
  }

  return (
    fillOpacityRules.length > 0 &&
    fillOpacityRules.every(
      (entry) => !hasDataEncoding([entry]) && entry.value === 0
    )
  );
};

export const hasGeoAreaEncoding = (
  update: typeof channelsSchema.Type | undefined
) => {
  const fillRules = array(update?.fill);
  const fillOpacityRules = array(update?.fillOpacity);
  const opacityRules = array(update?.opacity);
  const strokeRules = array(update?.stroke);

  return (
    !isTransparentFill(fillRules, fillOpacityRules, strokeRules) &&
    (hasDataEncoding(fillRules) ||
      hasDataEncoding(fillOpacityRules) ||
      hasDataEncoding(opacityRules))
  );
};

const FULL_CIRCLE = 2 * Math.PI - 1e-9;

const panelArcRange = (scene: Scene) => {
  let sweep = 0;
  let start = Number.POSITIVE_INFINITY;

  for (const item of scene.items) {
    const a: unknown = "startAngle" in item ? item.startAngle : undefined;
    const b: unknown = "endAngle" in item ? item.endAngle : undefined;

    if (!Predicate.isNumber(a) || !Predicate.isNumber(b)) {
      return null;
    }

    sweep += Math.abs(b - a);
    start = Math.min(start, a, b);
  }

  return sweep > 0 ? { start, sweep } : null;
};

/** Detects sibling arc panels that split one circle across distinct start angles rather than independent pies or half-donuts. */
export const isSplitPie = (scenes: readonly Scene[]) => {
  const ranges = scenes
    .values()
    .map(panelArcRange)
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .toArray();

  const [first] = ranges;

  return (
    first !== undefined &&
    ranges.length > 1 &&
    ranges.some(({ sweep }) => sweep < FULL_CIRCLE) &&
    ranges.some(({ start }) => Math.abs(start - first.start) > 1e-6)
  );
};
