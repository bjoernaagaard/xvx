import { Predicate, Schema } from "effect";

import { barScale, scaleOrigin } from "./bar-channels.ts";
import {
  collectScaleDatasets,
  dataSetSchema,
  extendDatasetLineage,
  scaleTypeSchema,
} from "./dataset-lineage.ts";
import type { DatasetLineage } from "./dataset-lineage.ts";
import {
  channelsSchema,
  hasGeoAreaEncoding,
  toRuleArray,
} from "./mark-encoding.ts";
import type { EndpointObject, ProductionRule } from "./mark-encoding.ts";

const projectionSchema = Schema.Struct({
  name: Schema.String,
  type: Schema.optional(Schema.Unknown),
});

const compiledMarkSchema = Schema.Struct({
  data: Schema.optional(Schema.Array(dataSetSchema)),
  encode: Schema.optional(
    Schema.Struct({
      enter: Schema.optional(channelsSchema),
      update: Schema.optional(channelsSchema),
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

export interface CompiledTargets {
  readonly arcMarks: {
    readonly blocked: boolean;
    readonly local: boolean;
    readonly dataName: string;
  }[];
  readonly bars: {
    readonly axis: "x" | "y";
    readonly blocked: boolean;
    readonly local: boolean;
    readonly scaleName: string;
  }[];
  hasUnresolvedProjection: boolean;
  hasMercatorChoropleth: boolean;
  hasQuantitativeChoropleth: boolean;
  hasUnresolvedBarMark: boolean;
  readonly verticalTimeSeriesMarks: ("area" | "line")[];
}

export interface InheritedContext {
  readonly raw: boolean;
  readonly localScales: ReadonlySet<string>;
  readonly localData: ReadonlySet<string>;
  readonly lineage: DatasetLineage;
  readonly projections: ReadonlyMap<string, string | null>;
  readonly origins: ReadonlyMap<string, number | string | null>;
  readonly scaleDatasets: ReadonlyMap<string, ReadonlySet<string>>;
  readonly scales: ReadonlyMap<string, string>;
}

const MAGNITUDE_SCALES = new Set(["linear", "pow", "sqrt", "symlog"]);

const QUANTITATIVE_SCALES = new Set(["linear", "log", "pow", "sqrt", "symlog"]);

const TEMPORAL_SCALES = new Set(["time", "utc"]);
const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

const hasStyle = (style: CompiledMark["style"], name: string) =>
  Predicate.isString(style) ? style === name : (style?.includes(name) ?? false);

const firstEndpoint = (rule: ProductionRule | undefined) => {
  const [first] = toRuleArray(rule);

  return first;
};

const extractFieldName = (field: EndpointObject["field"]) =>
  Predicate.isString(field) ? field : undefined;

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

  if (
    decoded.type !== "rect" ||
    (!ctx.raw && !hasStyle(decoded.style, "bar")) ||
    !update
  ) {
    return;
  }

  const dataName = decoded.from?.data;

  if (dataName === undefined) {
    return;
  }

  const bins = ctx.lineage.binFields.get(dataName) ?? EMPTY_STRING_SET;
  const stacks = ctx.lineage.stackFields.get(dataName) ?? EMPTY_STRING_SET;
  const endpoints = [update.x, update.x2, update.y, update.y2];

  if (
    endpoints.some((rule) =>
      toRuleArray(rule).some((entry) =>
        bins.has(extractFieldName(entry.field) ?? "")
      )
    )
  ) {
    return;
  }

  inspectAxes(update, ctx, targets, stacks, dataName);
};

const inspectAxes = (
  update: typeof channelsSchema.Type,
  ctx: InheritedContext,
  targets: CompiledTargets,
  stacks: ReadonlySet<string>,
  dataName: string
) => {
  let ambiguous = false;

  for (const axis of ["y", "x"] as const) {
    const scaleName = barScale(update, axis, ctx, stacks, dataName);

    if (scaleName === null) {
      ambiguous = true;
      continue;
    }

    if (
      Predicate.isString(scaleName) &&
      MAGNITUDE_SCALES.has(ctx.scales.get(scaleName) ?? "")
    ) {
      targets.bars.push({
        axis,
        blocked: isScaleBlocked(scaleName, dataName, ctx),
        local: ctx.localScales.has(scaleName),
        scaleName,
      });

      return;
    }
  }

  if (ambiguous) {
    targets.hasUnresolvedBarMark = true;
  }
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
    (!ctx.raw && hasStyle(decoded.style, "geoshape")) ||
    geoTransform !== undefined;

  if (!isGeoMark) {
    return;
  }

  const update = decoded.encode?.update;

  if (!hasGeoAreaEncoding(update)) {
    return;
  }

  const projName = geoTransform?.projection ?? "projection";

  if (ctx.projections.get(projName) === null) {
    targets.hasUnresolvedProjection = true;
  }

  if (ctx.projections.get(projName) === "mercator") {
    targets.hasMercatorChoropleth = true;
  }

  inspectFill(update, ctx, targets);
};

const inspectFill = (
  update: typeof channelsSchema.Type | undefined,
  ctx: InheritedContext,
  targets: CompiledTargets
) => {
  const opacity = [update?.fillOpacity, update?.opacity].flatMap(toRuleArray);

  if (
    opacity.some(
      (entry) => entry.scale === undefined && entry.field !== undefined
    )
  ) {
    targets.hasQuantitativeChoropleth = true;
  }

  for (const fillEntry of [...toRuleArray(update?.fill), ...opacity]) {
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

  const x = firstEndpoint(decoded.encode?.update?.x);
  const y = firstEndpoint(decoded.encode?.update?.y);

  if (ctx.raw && (x?.field === undefined || y?.field === undefined)) {
    return;
  }

  const xScale = x?.scale;
  const yScale = y?.scale;

  if (xScale === undefined || yScale === undefined) {
    return;
  }

  const xType = ctx.scales.get(xScale) ?? "linear";
  const yType = ctx.scales.get(yScale) ?? "linear";

  if (TEMPORAL_SCALES.has(yType) && QUANTITATIVE_SCALES.has(xType)) {
    targets.verticalTimeSeriesMarks.push(decoded.type);
  }
};

const inspectArc = (
  mark: CompiledMark,
  update: typeof channelsSchema.Type,
  ctx: InheritedContext,
  targets: CompiledTargets
) => {
  if (
    mark.type === "arc" &&
    mark.from?.data !== undefined &&
    !ctx.lineage.hierarchies.has(mark.from.data) &&
    (!ctx.raw ||
      ctx.lineage.pieDatasets.has(mark.from.data) ||
      [update.startAngle, update.endAngle].some((rule) =>
        toRuleArray(rule).some(
          (entry) => entry.field !== undefined || entry.signal !== undefined
        )
      ))
  ) {
    targets.arcMarks.push({
      blocked: ctx.lineage.blockedDatasets.has(mark.from.data),
      local: ctx.localData.has(mark.from.data),
      dataName: mark.from.data,
    });
  }
};

const groupProjections = (mark: CompiledMark, inherited: InheritedContext) => {
  const projections = new Map(inherited.projections);

  for (const proj of mark.projections ?? []) {
    const type = proj.type ?? "mercator";
    projections.set(
      proj.name,
      Predicate.isString(type) ? type.toLowerCase() : null
    );
  }

  return projections;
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
    const origins = new Map(inherited.origins);

    for (const scale of rawMark.scales ?? []) {
      scales.set(scale.name, scale.type ?? "linear");
      origins.set(scale.name, scaleOrigin(scale));
    }

    const scaleDatasets = collectScaleDatasets(
      rawMark.scales,
      inherited.scaleDatasets
    );

    const projections = groupProjections(rawMark, inherited);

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
      raw: inherited.raw,
      localScales: new Set([
        ...inherited.localScales,
        ...(rawMark.scales ?? []).map((scale) => scale.name),
      ]),
      localData: new Set([
        ...inherited.localData,
        ...(groupDatasets ?? []).map((dataset) => dataset.name),
      ]),
      lineage,
      projections,
      origins,
      scaleDatasets,
      scales,
    };

    const update = { ...rawMark.encode?.enter, ...rawMark.encode?.update };
    const mark = { ...rawMark, encode: { update } };
    inspectBarMark(mark, ctx, targets);
    inspectChoroplethMark(mark, ctx, targets);
    inspectVerticalTimeMark(mark, ctx, targets);

    inspectArc(mark, update, ctx, targets);

    if (rawMark.marks !== undefined) {
      collectCompiledTargets(rawMark.marks, ctx, targets);
    }
  }
};
