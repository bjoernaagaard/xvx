import { Predicate, Schema } from "effect";

import {
  collectScaleDatasets,
  dataSetSchema,
  extendDatasetLineage,
  scaleTypeSchema,
} from "./dataset-lineage.ts";
import type { DatasetLineage } from "./dataset-lineage.ts";
import {
  channelsSchema,
  endpointObjectSchema,
  hasGeoAreaEncoding,
  toRuleArray,
} from "./mark-encoding.ts";
import type { EndpointObject, ProductionRule } from "./mark-encoding.ts";

const projectionSchema = Schema.Struct({
  name: Schema.String,
  type: Schema.optional(Schema.String),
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
  readonly projections: ReadonlyMap<string, string>;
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

const isBaseline = (anchor: EndpointObject, extent: string, raw: boolean) =>
  anchor.value === 0 ||
  (anchor.scale !== undefined && Predicate.isNumber(anchor.value)) ||
  anchor.group === extent ||
  anchor.signal === extent ||
  (!raw && (anchor.signal !== undefined || anchor.value !== undefined));

const magnitudeScale = (
  measure: EndpointObject,
  anchor: EndpointObject,
  stacks: ReadonlySet<string>,
  raw: boolean,
  extent: string
) => {
  if (
    measure.scale === undefined ||
    !Predicate.isString(measure.field) ||
    measure.test !== undefined ||
    anchor.test !== undefined ||
    (anchor.scale !== undefined && anchor.scale !== measure.scale)
  ) {
    return null;
  }

  if (Predicate.isString(anchor.field)) {
    return stacks.has(measure.field) &&
      stacks.has(anchor.field) &&
      measure.field !== anchor.field
      ? measure.scale
      : undefined;
  }

  if (Predicate.isObject(anchor.field)) {
    return anchor.field["group"] === extent ? measure.scale : undefined;
  }

  return isBaseline(anchor, extent, raw) ? measure.scale : null;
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
    ) ||
    (ctx.raw &&
      toRuleArray(update.fillOpacity).some(
        (entry) => entry.signal !== undefined
      ))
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
  for (const axis of ["y", "x"] as const) {
    const first = update[axis];
    const second = axis === "y" ? update.y2 : update.x2;

    if (
      !Schema.is(endpointObjectSchema)(first) ||
      !Schema.is(endpointObjectSchema)(second)
    ) {
      continue;
    }

    const extent = axis === "y" ? "height" : "width";

    const scaleName =
      magnitudeScale(first, second, stacks, ctx.raw, extent) ??
      magnitudeScale(second, first, stacks, ctx.raw, extent);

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

  if (ctx.projections.get(projName) === "mercator") {
    targets.hasMercatorChoropleth = true;
  }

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
        projections.set(proj.name, proj.type.toLowerCase());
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
