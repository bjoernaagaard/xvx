import { Predicate, Schema } from "effect";
import { array, extent, sceneVisit } from "vega";
import type { Scene } from "vega";

import { barScale, scaleOrigin } from "./bar-channels.ts";
import {
  collectBlockedScales,
  dataSetSchema,
  extendDatasetLineage,
  scaleTypeSchema,
} from "./dataset-lineage.ts";
import type { DatasetLineage } from "./dataset-lineage.ts";
import {
  channelsSchema,
  classifyQuantitativeFill,
  countVisibleArcSlices,
  hasGeoAreaEncoding,
  hasOnlyNonArealGeometries,
  partitionPiePanels,
} from "./mark-encoding.ts";
import type { ProductionRule } from "./mark-encoding.ts";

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
        Schema.Struct({ data: Schema.String, name: Schema.String })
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

type PathSegment = number | string;

export const MAX_PIE_SLICES = 5;

export interface RealizedPieMark {
  readonly blocked: boolean;
  readonly dataPath: readonly PathSegment[] | undefined;
  readonly failingPanelCount: number;
  readonly markName: string | undefined;
  readonly markPath: readonly PathSegment[];
  readonly panelCount: number;
  readonly sliceCount: number | null;
  readonly unresolved: boolean;
}

export interface ChoroplethTarget {
  readonly channel: "color" | "fill" | "fillOpacity" | "opacity";
  readonly markName: string | undefined;
  readonly markPath: readonly PathSegment[];
  readonly mercator: boolean;
  readonly projectionPath: readonly PathSegment[] | undefined;
  readonly quantitative: boolean;
  readonly unresolvedProjection: boolean;
}

export interface TimeSeriesTarget {
  readonly markName: string | undefined;
  readonly markPath: readonly PathSegment[];
  readonly markType: "area" | "line";
}

export interface CompiledTargets {
  readonly bars: {
    readonly axis: "x" | "y";
    readonly blocked: boolean;
    readonly local: boolean;
    readonly markName: string | undefined;
    readonly markPath: readonly PathSegment[];
    readonly scaleName: string;
    readonly scalePath: readonly PathSegment[] | undefined;
  }[];
  readonly choropleths: ChoroplethTarget[];
  readonly pieMarks: RealizedPieMark[];
  readonly unresolvedBarPaths: {
    readonly markName: string | undefined;
    readonly markPath: readonly PathSegment[];
  }[];
  readonly verticalTimeSeriesMarks: TimeSeriesTarget[];
}

export interface InheritedContext {
  readonly blockedGroup: boolean;
  readonly blockedScales: ReadonlySet<string>;
  readonly dataPaths: ReadonlyMap<string, readonly PathSegment[]>;
  readonly defaultProjection: string | null;
  readonly lineage: DatasetLineage;
  readonly localScales: ReadonlySet<string>;
  readonly origins: ReadonlyMap<string, number | string | null>;
  readonly path: readonly PathSegment[];
  readonly projectionPaths: ReadonlyMap<string, readonly PathSegment[]>;
  readonly projections: ReadonlyMap<string, string | null>;
  readonly raw: boolean;
  readonly scalePaths: ReadonlyMap<string, readonly PathSegment[]>;
  readonly scales: ReadonlyMap<string, string>;
  readonly scenes: readonly (Scene | undefined)[];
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

const isScaleBlocked = (
  scaleName: string,
  markDataName: string | undefined,
  ctx: InheritedContext
) =>
  (markDataName !== undefined &&
    ctx.lineage.blockedDatasets.has(markDataName)) ||
  ctx.blockedScales.has(scaleName);

const inspectBarMark = (
  decoded: CompiledMark,
  ctx: InheritedContext,
  targets: CompiledTargets,
  markPath: readonly PathSegment[]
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
  let ambiguous = false;

  for (const axis of ["y", "x"] as const) {
    const scaleName = barScale(update, axis, ctx, bins, stacks, dataName);

    if (scaleName === null) {
      ambiguous = true;
      continue;
    }

    if (Predicate.isString(scaleName)) {
      targets.bars.push({
        axis,
        blocked: isScaleBlocked(scaleName, dataName, ctx),
        local: ctx.localScales.has(scaleName),
        markName: decoded.name,
        markPath,
        scaleName,
        scalePath: ctx.scalePaths.get(scaleName),
      });

      return;
    }
  }

  if (ambiguous) {
    targets.unresolvedBarPaths.push({ markName: decoded.name, markPath });
  }
};

const inspectChoroplethMark = (
  decoded: CompiledMark,
  ctx: InheritedContext,
  targets: CompiledTargets,
  markPath: readonly PathSegment[]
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

  if (!hasGeoAreaEncoding(update) || hasOnlyNonArealGeometries(ctx.scenes)) {
    return;
  }

  const projName = geoTransform?.projection ?? "projection";
  const projType = ctx.projections.get(projName);

  const { channel, quantitative } = classifyQuantitativeFill(
    update,
    ctx.scales
  );

  targets.choropleths.push({
    channel,
    markName: decoded.name,
    markPath,
    mercator: projType === "mercator",
    projectionPath: ctx.projectionPaths.get(projName),
    quantitative,
    unresolvedProjection: projType === null,
  });
};

const inspectVerticalTimeMark = (
  decoded: CompiledMark,
  ctx: InheritedContext,
  targets: CompiledTargets,
  markPath: readonly PathSegment[]
) => {
  if (decoded.type !== "line" && decoded.type !== "area") {
    return;
  }

  const x = firstEndpoint(decoded.encode?.update?.x);
  const y = firstEndpoint(decoded.encode?.update?.y);

  if (
    (ctx.raw && (x?.field === undefined || y?.field === undefined)) ||
    x?.scale === undefined ||
    y?.scale === undefined
  ) {
    return;
  }

  const xType = ctx.scales.get(x.scale) ?? "linear";
  const yType = ctx.scales.get(y.scale) ?? "linear";

  if (TEMPORAL_SCALES.has(yType) && QUANTITATIVE_SCALES.has(xType)) {
    targets.verticalTimeSeriesMarks.push({
      markName: decoded.name,
      markPath,
      markType: decoded.type,
    });
  }
};

const inspectArc = (
  mark: CompiledMark,
  update: typeof channelsSchema.Type,
  ctx: InheritedContext,
  targets: CompiledTargets,
  markPath: readonly PathSegment[]
) => {
  const hasAngularEncoding =
    mark.from?.data !== undefined &&
    (ctx.lineage.pieDatasets.has(mark.from.data) ||
      [update.startAngle, update.endAngle].some((rule) =>
        array(rule).some(
          (entry) => entry.field !== undefined || entry.signal !== undefined
        )
      ));

  if (
    mark.type !== "arc" ||
    mark.from?.data === undefined ||
    ctx.lineage.hierarchies.has(mark.from.data) ||
    !hasAngularEncoding
  ) {
    return;
  }

  const dataBlocked = ctx.lineage.blockedDatasets.has(mark.from.data);
  const blocked = dataBlocked || ctx.blockedGroup;

  if (!blocked && ctx.scenes.length === 0) {
    return;
  }

  const defined = dataBlocked
    ? []
    : ctx.scenes.filter((scene): scene is Scene => scene !== undefined);

  const { hasSplit, resolved } = partitionPiePanels(defined);
  const counts = resolved.map(countVisibleArcSlices);

  targets.pieMarks.push({
    blocked,
    dataPath: ctx.dataPaths.get(mark.from.data),
    failingPanelCount: counts.filter((count) => count > MAX_PIE_SLICES).length,
    markName: mark.name,
    markPath,
    panelCount: ctx.scenes.length,
    sliceCount: extent(counts)[1] ?? null,
    unresolved: blocked || hasSplit || defined.length < ctx.scenes.length,
  });
};

const childScenes = (
  ctx: InheritedContext,
  mark: CompiledMark,
  index: number
) => {
  const scenes: (Scene | undefined)[] = [];
  const name = mark.name === "" ? undefined : mark.name;

  if (mark.type !== "group" && mark.type !== "arc" && mark.type !== "shape") {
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

const groupProjections = (
  mark: CompiledMark,
  inherited: InheritedContext,
  markPath: readonly PathSegment[]
) => {
  const projections = new Map(inherited.projections);
  const projectionPaths = new Map(inherited.projectionPaths);

  for (const [projIndex, proj] of (mark.projections ?? []).entries()) {
    const type = proj.type ?? inherited.defaultProjection;
    projections.set(
      proj.name,
      Predicate.isString(type) ? type.toLowerCase() : null
    );
    projectionPaths.set(proj.name, [...markPath, "projections", projIndex]);
  }

  return { projectionPaths, projections };
};

/** Walks compiled Vega mark groups to classify magnitude bars, pie arcs, choropleths, and time-series marks. */
export const collectCompiledTargets = (
  { marks = [], axes = [] }: Pick<CompiledMark, "marks" | "axes">,
  inherited: InheritedContext,
  targets: CompiledTargets
) => {
  for (const [index, rawMark] of marks.entries()) {
    const markPath: readonly PathSegment[] = [
      ...inherited.path,
      "marks",
      index,
    ];

    if (!Schema.is(compiledMarkSchema)(rawMark)) {
      if (Predicate.isObject(rawMark) && rawMark["type"] === "rect") {
        const markName = Predicate.isString(rawMark["name"])
          ? rawMark["name"]
          : undefined;

        targets.unresolvedBarPaths.push({ markName, markPath });
      }

      continue;
    }

    const scales = new Map(inherited.scales);
    const scalePaths = new Map(inherited.scalePaths);
    const origins = new Map(inherited.origins);

    for (const [scaleIndex, scale] of (rawMark.scales ?? []).entries()) {
      scales.set(scale.name, scale.type ?? "linear");
      scalePaths.set(scale.name, [...markPath, "scales", scaleIndex]);
      origins.set(scale.name, scaleOrigin(scale));
    }

    const dataPaths = new Map(inherited.dataPaths);

    for (const [dataIndex, dataset] of (rawMark.data ?? []).entries()) {
      dataPaths.set(dataset.name, [...markPath, "data", dataIndex]);
    }

    const { projectionPaths, projections } = groupProjections(
      rawMark,
      inherited,
      markPath
    );

    const lineage = extendDatasetLineage(
      rawMark.data,
      inherited.lineage,
      rawMark.from?.facet
    );

    const blockedScales = collectBlockedScales(
      rawMark.scales,
      lineage.blockedDatasets,
      inherited.blockedScales
    );

    const ctx: InheritedContext = {
      blockedGroup: isGroupBlocked(rawMark, inherited),
      blockedScales,
      dataPaths,
      defaultProjection: inherited.defaultProjection,
      lineage,
      localScales: new Set([
        ...inherited.localScales,
        ...(rawMark.scales ?? []).map((scale) => scale.name),
      ]),
      origins,
      path: markPath,
      projectionPaths,
      projections,
      raw: inherited.raw,
      scalePaths,
      scales,
      // Gap: Vega places axes before user marks in scene order. https://github.com/vega/vega/blob/main/packages/vega-parser/src/parsers/scope.js
      scenes: childScenes(inherited, rawMark, axes.length + index),
    };

    const update = { ...rawMark.encode?.enter, ...rawMark.encode?.update };
    const mark = { ...rawMark, encode: { update } };
    inspectBarMark(mark, ctx, targets, markPath);
    inspectChoroplethMark(mark, ctx, targets, markPath);
    inspectVerticalTimeMark(mark, ctx, targets, markPath);
    inspectArc(mark, update, ctx, targets, markPath);

    if (rawMark.marks !== undefined) {
      collectCompiledTargets(rawMark, ctx, targets);
    }
  }
};
