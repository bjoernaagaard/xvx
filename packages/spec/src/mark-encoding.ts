import { isTransparentColor } from "@xvx/core";
import { Schema, Predicate } from "effect";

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

export const toRuleArray = (rule: ProductionRule | undefined) => {
  if (rule === undefined) {
    return [] satisfies readonly EndpointObject[];
  }

  if (Schema.is(endpointObjectSchema)(rule)) {
    return [rule] satisfies readonly EndpointObject[];
  }

  return rule satisfies readonly EndpointObject[];
};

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
  const fillRules = toRuleArray(update?.fill);
  const fillOpacityRules = toRuleArray(update?.fillOpacity);
  const opacityRules = toRuleArray(update?.opacity);
  const strokeRules = toRuleArray(update?.stroke);

  return (
    !isTransparentFill(fillRules, fillOpacityRules, strokeRules) &&
    (hasDataEncoding(fillRules) ||
      hasDataEncoding(fillOpacityRules) ||
      hasDataEncoding(opacityRules))
  );
};
