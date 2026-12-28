import { Predicate, Schema } from "effect";
import { array, extent, sceneVisit } from "vega";
import type { Scene } from "vega";

import { barScale, scaleOrigin } from "./bar-channels.ts";
import {
  collectScaleDatasets,
  dataSetSchema,
  extendDatasetLineage,
  scaleTypeSchema,
} from "./dataset-lineage.ts";
import type { DatasetLineage } from "./dataset-lineage.ts";
import { channelsSchema, hasGeoAreaEncoding } from "./mark-encoding.ts";
import type { EndpointObject, ProductionRule } from "./mark-encoding.ts";

const projectionSchema = Schema.Struct({
  name: Schema.String,
  type: Schema.optional(Schema.Unknown),
});

const compiledMarkSchema = Schema.Struct({
  axes: Schema.optional(Schema.Array(Schema.Unknown)),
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

export const MAX_PIE_SLICES = 5;

export interface RealizedPieMark {
  readonly panelCount: number;
  readonly failingPanelCount: number;
  readonly unresolved: boolean;
  readonly blocked: boolean;
  readonly sliceCount: number | null;
}

export interface CompiledTargets {
  readonly pieMarks: RealizedPieMark[];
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
  readonly blockedGroup: boolean;
  readonly localScales: ReadonlySet<string>;
  readonly scenes: readonly (Scene | undefined)[];
  readonly lineage: DatasetLineage;
  readonly defaultProjection: string | null;
  readonly projections: ReadonlyMap<string, string | null>;
  readonly origins: ReadonlyMap<string, number | string | null>;
  readonly scaleDatasets: ReadonlyMap<string, ReadonlySet<string>>;
  readonly scales: ReadonlyMap<string, string>;
}

const QUANTITATIVE_SCALES = new Set(["linear", "log", "pow", "sqrt", "symlog"]);

const TEMPORAL_SCALES = new Set(["time", "utc"]);
const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

const hasStyle = (style: CompiledMark["style"], name: string) =>
  Predicate.isString(style) ? style === name : (style?.includes(name) ?? false);

const firstEndpoint = (rule: ProductionRule | undefined) => {
  const [first] = array(rule);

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
      array(rule).some((entry) => bins.has(extractFieldName(entry.field) ?? ""))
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

    if (Predicate.isString(scaleName)) {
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
  const opacity = [update?.fillOpacity, update?.opacity].flatMap(array);

  if (
    opacity.some(
      (entry) => entry.scale === undefined && entry.field !== undefined
    )
  ) {
    targets.hasQuantitativeChoropleth = true;
  }

  for (const fillEntry of [...array(update?.fill), ...opacity]) {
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
        array(rule).some(
          (entry) => entry.field !== undefined || entry.signal !== undefined
        )
      ))
  ) {
    const blocked =
      ctx.lineage.blockedDatasets.has(mark.from.data) ||
      (ctx.blockedGroup && ctx.scenes.length === 0);

    if (!blocked && ctx.scenes.length === 0) {
      return;
    }

    const split =
      ctx.scenes.length > 1 && ctx.lineage.splitPies.has(mark.from.data);

    const counts =
      blocked || split
        ? []
        : ctx.scenes
            .map((scene) => scene?.items.length)
            .filter(Predicate.isNumber);

    targets.pieMarks.push({
      blocked,
      unresolved: blocked || split || counts.length < ctx.scenes.length,
      sliceCount: extent(counts)[1] ?? null,
      panelCount: ctx.scenes.length,
      failingPanelCount: counts.filter((count) => count > MAX_PIE_SLICES)
        .length,
    });
  }
};

const childScenes = (
  ctx: InheritedContext,
  mark: CompiledMark,
  index: number
) => {
  const scenes: (Scene | undefined)[] = [];
  const name = mark.name === "" ? undefined : mark.name;

  if (mark.type !== "group" && mark.type !== "arc") {
    return scenes;
  }

  for (const group of ctx.scenes) {
    if (!group) {
      scenes.push(undefined);
      continue;
    }

    sceneVisit(group, (panel) => {
      if (
        "items" in panel &&
        !("marktype" in panel) &&
        panel.items.length > 0
      ) {
        const child = panel.items[index];
        scenes.push(
          child?.marktype === mark.type && child?.name === name
            ? child
            : undefined
        );
      }
    });
  }

  return scenes;
};

const isGroupBlocked = (mark: CompiledMark, inherited: InheritedContext) => {
  const source = mark.from?.facet?.data ?? mark.from?.data;

  return (
    inherited.blockedGroup ||
    (mark.type === "group" &&
      source !== undefined &&
      inherited.lineage.blockedDatasets.has(source))
  );
};

const groupProjections = (mark: CompiledMark, inherited: InheritedContext) => {
  const projections = new Map(inherited.projections);

  for (const proj of mark.projections ?? []) {
    const type = proj.type ?? inherited.defaultProjection;
    projections.set(
      proj.name,
      Predicate.isString(type) ? type.toLowerCase() : null
    );
  }

  return projections;
};

/** Walks compiled Vega mark groups to classify magnitude bars, pie arcs, choropleths, and time-series marks. */
export const collectCompiledTargets = (
  { marks = [], axes = [] }: Pick<CompiledMark, "marks" | "axes">,
  inherited: InheritedContext,
  targets: CompiledTargets
) => {
  for (const [index, rawMark] of marks.entries()) {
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

    const lineage = extendDatasetLineage(
      rawMark.data,
      inherited.lineage,
      rawMark.from?.facet
    );

    const ctx: InheritedContext = {
      blockedGroup: isGroupBlocked(rawMark, inherited),
      raw: inherited.raw,
      defaultProjection: inherited.defaultProjection,
      localScales: new Set([
        ...inherited.localScales,
        ...(rawMark.scales ?? []).map((scale) => scale.name),
      ]),
      // Gap: Vega places axes before user marks in scene order. https://github.com/vega/vega/blob/main/packages/vega-parser/src/parsers/scope.js
      scenes: childScenes(inherited, rawMark, axes.length + index),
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
      collectCompiledTargets(rawMark, ctx, targets);
    }
  }
};
