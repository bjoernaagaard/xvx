import { isTransparentColor } from "@xvx/core";
import { Predicate, Schema } from "effect";

import {
  collectScaleDatasets,
  dataSetSchema,
  extendDatasetLineage,
  scaleTypeSchema,
} from "./dataset-lineage.ts";
import type { DatasetLineage } from "./dataset-lineage.ts";

const projectionSchema = Schema.Struct({
  name: Schema.String,
  type: Schema.optional(Schema.String),
});

const endpointObjectSchema = Schema.Struct({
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

const compiledMarkSchema = Schema.Struct({
  data: Schema.optional(Schema.Array(dataSetSchema)),
  encode: Schema.optional(
    Schema.Struct({
      update: Schema.optional(
        Schema.Struct({
          fill: Schema.optional(productionRuleSchema),
          fillOpacity: Schema.optional(productionRuleSchema),
          opacity: Schema.optional(productionRuleSchema),
          stroke: Schema.optional(productionRuleSchema),
          x: Schema.optional(productionRuleSchema),
          x2: Schema.optional(productionRuleSchema),
          y: Schema.optional(productionRuleSchema),
          y2: Schema.optional(productionRuleSchema),
        })
      ),
    })
  ),
  from: Schema.optional(
    Schema.Struct({
      data: Schema.optional(Schema.String),
      facet: Schema.optional(
        Schema.Struct({
          data: Schema.String,
          name: Schema.String,
        })
      ),
    })
  ),
  marks: Schema.optional(Schema.Array(Schema.Unknown)),
  name: Schema.optional(Schema.String),
  projections: Schema.optional(Schema.Array(projectionSchema)),
  scales: Schema.optional(Schema.Array(scaleTypeSchema)),
  style: Schema.optional(
    Schema.Union([Schema.String, Schema.Array(Schema.String)])
  ),
  transform: Schema.optional(
    Schema.Array(
      Schema.Struct({
        projection: Schema.optional(Schema.String),
        type: Schema.optional(Schema.String),
      })
    )
  ),
  type: Schema.optional(Schema.String),
});

type CompiledMark = typeof compiledMarkSchema.Type;

type EndpointObject = typeof endpointObjectSchema.Type;

type ProductionRule = typeof productionRuleSchema.Type;

export interface CompiledTargets {
  readonly arcMarks: {
    readonly blocked: boolean;
    readonly dataName: string;
  }[];
  readonly bars: {
    readonly axis: "x" | "y";
    readonly blocked: boolean;
    readonly scaleName: string;
  }[];
  hasMercatorChoropleth: boolean;
  hasQuantitativeChoropleth: boolean;
  hasUnresolvedBarMark: boolean;
  readonly verticalTimeSeriesMarks: ("area" | "line")[];
}

export interface InheritedContext {
  readonly lineage: DatasetLineage;
  readonly projections: ReadonlyMap<string, string>;
  readonly scaleDatasets: ReadonlyMap<string, ReadonlySet<string>>;
  readonly scales: ReadonlyMap<string, string>;
}

const NON_LINEAR_SCALES = new Set([
  "band",
  "log",
  "ordinal",
  "point",
  "time",
  "utc",
]);

const QUANTITATIVE_SCALES = new Set(["linear", "log", "pow", "sqrt", "symlog"]);

const TEMPORAL_SCALES = new Set(["time", "utc"]);
const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

const hasStyle = (style: CompiledMark["style"], name: string) =>
  Predicate.isString(style) ? style === name : (style?.includes(name) ?? false);

const toRuleArray = (rule: ProductionRule | undefined) => {
  if (rule === undefined) {
    return [] satisfies readonly EndpointObject[];
  }

  if (Schema.is(endpointObjectSchema)(rule)) {
    return [rule] satisfies readonly EndpointObject[];
  }

  return rule satisfies readonly EndpointObject[];
};

const firstEndpoint = (rule: ProductionRule | undefined) => {
  const [first] = toRuleArray(rule);

  return first;
};

const extractFieldName = (field: EndpointObject["field"]) =>
  Predicate.isString(field) ? field : undefined;

const isMagnitudeChannel = (
  primary: EndpointObject | undefined,
  secondary: EndpointObject | undefined,
  binFields: ReadonlySet<string>,
  stackFields: ReadonlySet<string>
) => {
  if (primary?.scale === undefined || secondary === undefined) {
    return false;
  }

  const primaryField = extractFieldName(primary.field);
  const secondaryField = extractFieldName(secondary.field);

  if (
    (primaryField !== undefined && binFields.has(primaryField)) ||
    (secondaryField !== undefined && binFields.has(secondaryField))
  ) {
    return false;
  }

  if (secondary.value === 0) {
    return true;
  }

  if (
    primaryField !== undefined &&
    secondaryField !== undefined &&
    stackFields.has(primaryField) &&
    stackFields.has(secondaryField)
  ) {
    return true;
  }

  return (
    secondary.field === undefined &&
    (secondary.group !== undefined ||
      secondary.signal !== undefined ||
      secondary.value !== undefined)
  );
};

const isScaleBlocked = (
  scaleName: string,
  markDataName: string | undefined,
  ctx: InheritedContext
) => {
  if (
    markDataName !== undefined &&
    ctx.lineage.blockedDatasets.has(markDataName)
  ) {
    return true;
  }

  const scaleData = ctx.scaleDatasets.get(scaleName);

  if (scaleData === undefined) {
    return false;
  }

  for (const name of scaleData) {
    if (ctx.lineage.blockedDatasets.has(name)) {
      return true;
    }
  }

  return false;
};

const inspectBarMark = (
  decoded: CompiledMark,
  ctx: InheritedContext,
  targets: CompiledTargets
) => {
  const update = decoded.encode?.update;

  if (decoded.type !== "rect" || !hasStyle(decoded.style, "bar") || !update) {
    return;
  }

  const dataName = decoded.from?.data;

  const bins =
    dataName === undefined
      ? EMPTY_STRING_SET
      : (ctx.lineage.binFields.get(dataName) ?? EMPTY_STRING_SET);

  const stacks =
    dataName === undefined
      ? EMPTY_STRING_SET
      : (ctx.lineage.stackFields.get(dataName) ?? EMPTY_STRING_SET);

  const yPrimary = firstEndpoint(update.y);
  const ySecondary = firstEndpoint(update.y2);
  const xPrimary = firstEndpoint(update.x);
  const xSecondary = firstEndpoint(update.x2);

  if (
    isMagnitudeChannel(yPrimary, ySecondary, bins, stacks) &&
    yPrimary?.scale !== undefined
  ) {
    const scaleType = ctx.scales.get(yPrimary.scale) ?? "linear";

    if (!NON_LINEAR_SCALES.has(scaleType)) {
      targets.bars.push({
        axis: "y",
        blocked: isScaleBlocked(yPrimary.scale, dataName, ctx),
        scaleName: yPrimary.scale,
      });
    }
  } else if (
    isMagnitudeChannel(xPrimary, xSecondary, bins, stacks) &&
    xPrimary?.scale !== undefined
  ) {
    const scaleType = ctx.scales.get(xPrimary.scale) ?? "linear";

    if (!NON_LINEAR_SCALES.has(scaleType)) {
      targets.bars.push({
        axis: "x",
        blocked: isScaleBlocked(xPrimary.scale, dataName, ctx),
        scaleName: xPrimary.scale,
      });
    }
  }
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

const hasGeoAreaEncoding = (
  update: NonNullable<CompiledMark["encode"]>["update"]
) => {
  const fillRules = toRuleArray(update?.fill);
  const fillOpacityRules = toRuleArray(update?.fillOpacity);
  const opacityRules = toRuleArray(update?.opacity);
  const strokeRules = toRuleArray(update?.stroke);

  return (
    hasDataEncoding(fillRules) ||
    hasDataEncoding(fillOpacityRules) ||
    (!isTransparentFill(fillRules, fillOpacityRules, strokeRules) &&
      hasDataEncoding(opacityRules))
  );
};

const inspectChoroplethMark = (
  decoded: CompiledMark,
  ctx: InheritedContext,
  targets: CompiledTargets
) => {
  if (decoded.type !== "shape") {
    return;
  }

  const geoTransform = decoded.transform?.find(
    (entry) => entry.type === "geoshape"
  );

  const isGeoMark =
    hasStyle(decoded.style, "geoshape") || geoTransform !== undefined;

  if (!isGeoMark) {
    return;
  }

  const update = decoded.encode?.update;

  if (!hasGeoAreaEncoding(update)) {
    return;
  }

  const projName = geoTransform?.projection ?? "projection";

  if (ctx.projections.get(projName) === "mercator") {
    targets.hasMercatorChoropleth = true;
  }

  for (const fillEntry of toRuleArray(update?.fill)) {
    if (fillEntry.scale === undefined) {
      continue;
    }

    const fillScaleType = ctx.scales.get(fillEntry.scale) ?? "linear";

    if (fillScaleType !== "ordinal" && fillScaleType !== "band") {
      targets.hasQuantitativeChoropleth = true;
    }
  }
};

const inspectVerticalTimeMark = (
  decoded: CompiledMark,
  ctx: InheritedContext,
  targets: CompiledTargets
) => {
  if (decoded.type !== "line" && decoded.type !== "area") {
    return;
  }

  const xScale = firstEndpoint(decoded.encode?.update?.x)?.scale;
  const yScale = firstEndpoint(decoded.encode?.update?.y)?.scale;

  if (xScale === undefined || yScale === undefined) {
    return;
  }

  const xType = ctx.scales.get(xScale) ?? "linear";
  const yType = ctx.scales.get(yScale) ?? "linear";

  if (TEMPORAL_SCALES.has(yType) && QUANTITATIVE_SCALES.has(xType)) {
    targets.verticalTimeSeriesMarks.push(decoded.type);
  }
};

/** Walks compiled Vega mark groups to classify magnitude bars, pie arcs, choropleths, and time-series marks. */
export const collectCompiledTargets = (
  rawMarks: readonly unknown[],
  inherited: InheritedContext,
  targets: CompiledTargets
) => {
  for (const rawMark of rawMarks) {
    if (!Schema.is(compiledMarkSchema)(rawMark)) {
      if (
        Predicate.isObject(rawMark) &&
        "type" in rawMark &&
        rawMark["type"] === "rect"
      ) {
        targets.hasUnresolvedBarMark = true;
      }

      continue;
    }

    const scales = new Map(inherited.scales);

    for (const scale of rawMark.scales ?? []) {
      scales.set(scale.name, scale.type ?? "linear");
    }

    const scaleDatasets = collectScaleDatasets(
      rawMark.scales,
      inherited.scaleDatasets
    );

    const projections = new Map(inherited.projections);

    for (const proj of rawMark.projections ?? []) {
      if (proj.type !== undefined) {
        projections.set(proj.name, proj.type);
      }
    }

    const groupDatasets =
      rawMark.from?.facet === undefined
        ? rawMark.data
        : [
            {
              name: rawMark.from.facet.name,
              source: rawMark.from.facet.data,
            },
            ...(rawMark.data ?? []),
          ];

    const lineage = extendDatasetLineage(groupDatasets, inherited.lineage);

    const ctx: InheritedContext = {
      lineage,
      projections,
      scaleDatasets,
      scales,
    };

    inspectBarMark(rawMark, ctx, targets);
    inspectChoroplethMark(rawMark, ctx, targets);
    inspectVerticalTimeMark(rawMark, ctx, targets);

    if (rawMark.type === "arc" && rawMark.from?.data !== undefined) {
      targets.arcMarks.push({
        blocked: lineage.blockedDatasets.has(rawMark.from.data),
        dataName: rawMark.from.data,
      });
    }

    if (rawMark.marks !== undefined) {
      collectCompiledTargets(rawMark.marks, ctx, targets);
    }
  }
};
