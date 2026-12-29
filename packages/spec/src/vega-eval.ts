import { decodeLenient } from "@xvx/core";
import { Effect, pipe, Predicate, Schema } from "effect";
import { Error as VegaError, extent, loader, logger, None, parse } from "vega";
import type { Scene, Spec, View } from "vega";
import { compile } from "vega-lite";
import type { TopLevelSpec } from "vega-lite";

import { scaleOrigin } from "./bar-channels.ts";
import { collectCompiledTargets } from "./compiled-marks.ts";
import type {
  ChoroplethTarget,
  CompiledTargets,
  RealizedPieMark,
  TimeSeriesTarget,
} from "./compiled-marks.ts";
import {
  collectBlockedScales,
  dataSetSchema,
  extendDatasetLineage,
} from "./dataset-lineage.ts";
import {
  boundedInterpreter,
  checkRuntime,
  checkScope,
} from "./evaluation-limits.ts";
import { createOfflineView } from "./offline-view.ts";
import { SpecLintError } from "./spec-error.ts";

const isTopLevelSpec = (value: unknown): value is TopLevelSpec =>
  Predicate.isObject(value);

const topLevelSpecFromJson = Schema.fromJsonString(
  Schema.declare(isTopLevelSpec)
);

const numericPairSchema = Schema.Tuple([Schema.Finite, Schema.Finite]);

export interface MagnitudeBarCheck {
  readonly axis: "x" | "y";
  readonly blocked: boolean;
  readonly domain: readonly [number, number] | null;
  readonly markName: string | undefined;
  readonly markPath: readonly (number | string)[];
  readonly scaleName: string;
  readonly scalePath: readonly (number | string)[] | undefined;
}

export interface EvaluatedVegaSpec {
  readonly blockedExternal: boolean;
  readonly choropleths: readonly ChoroplethTarget[];
  readonly magnitudeBars: readonly MagnitudeBarCheck[];
  readonly pieMarks: readonly RealizedPieMark[];
  readonly sourceSpec: Schema.Json;
  readonly unresolvedBarPaths: readonly {
    readonly markName: string | undefined;
    readonly markPath: readonly (number | string)[];
  }[];
  readonly verticalTimeSeriesMarks: readonly TimeSeriesTarget[];
}

interface ScaleWithDomain {
  readonly domain: () => readonly number[];
}

const isScaleWithDomain = (value: unknown): value is ScaleWithDomain =>
  Predicate.isFunction(value) &&
  "domain" in value &&
  Predicate.isFunction(value.domain);

const readScaleDomainFromView = (view: View, scaleName: string) =>
  Effect.try({
    catch: evaluationError,
    try: () => {
      const candidate: unknown = view.scale(scaleName);

      if (!isScaleWithDomain(candidate)) {
        return null;
      }

      const rawDomain: unknown = candidate.domain();

      if (!Array.isArray(rawDomain) || rawDomain.length < 2) {
        return null;
      }

      const nums = rawDomain.filter(
        (value): value is number =>
          Predicate.isNumber(value) && Number.isFinite(value)
      );

      if (nums.length < 2) {
        return null;
      }

      return extent(nums);
    },
  }).pipe(
    Effect.flatMap((pair) =>
      pair === null
        ? Effect.succeed(null)
        : decodeLenient("vega.domain", numericPairSchema)(pair)
    ),
    Effect.orElseSucceed(() => null)
  );

// Gap: View.scenegraph() returns a Scenegraph wrapper, while the declared return type is Scene (https://github.com/vega/vega/blob/main/packages/vega-typings/types/runtime/index.d.ts).
const isGroupScene = (value: unknown): value is Scene =>
  Predicate.isObject(value) &&
  "marktype" in value &&
  value["marktype"] === "group" &&
  "items" in value &&
  Array.isArray(value["items"]);

const sceneRoot = (view: View) => {
  const graph = view.scenegraph();
  const root = "root" in graph ? graph.root : graph;

  return isGroupScene(root) ? root : undefined;
};

const failExternal = (kind: string): never => {
  throw new Error(`Offline spec evaluation blocks ${kind} loading.`);
};

const createOfflineLoader = (onBlocked: () => void) => {
  const instance = loader();

  const block = (kind: string) => {
    onBlocked();

    return failExternal(kind);
  };

  instance.file = async () => await Promise.try(() => block("local file"));
  instance.http = async () => await Promise.try(() => block("remote HTTP"));
  instance.load = async () => await Promise.try(() => block("external URL"));

  return instance;
};

const evaluationError = (cause: unknown) => {
  if (cause instanceof SpecLintError) {
    return cause;
  }

  if (cause instanceof TypeError && cause.message.includes("getContext")) {
    return new SpecLintError({ cause: "Canvas unavailable", stage: "canvas" });
  }

  return new SpecLintError({
    cause: "Vega evaluation failed",
    stage: "evaluate",
  });
};

const buildRootContext = (compiled: Spec, view: View, raw: boolean) => {
  const scales = new Map<string, string>();
  const scalePaths = new Map<string, readonly (number | string)[]>();

  for (const [scaleIndex, scale] of (compiled.scales ?? []).entries()) {
    scales.set(scale.name, scale.type ?? "linear");
    scalePaths.set(scale.name, ["scales", scaleIndex]);
  }

  const projections = new Map<string, string | null>();
  const projectionPaths = new Map<string, readonly (number | string)[]>();
  const configured = compiled.config?.projection?.type ?? "mercator";
  const defaultProjection = Predicate.isString(configured) ? configured : null;

  for (const [projIndex, proj] of (compiled.projections ?? []).entries()) {
    const type = proj.type ?? defaultProjection;

    projections.set(
      proj.name,
      Predicate.isString(type) ? type.toLowerCase() : null
    );
    projectionPaths.set(proj.name, ["projections", projIndex]);
  }

  const dataPaths = new Map<string, readonly (number | string)[]>();
  const parsedRootData: (typeof dataSetSchema.Type)[] = [];

  for (const [dataIndex, entry] of (compiled.data ?? []).entries()) {
    if (Schema.is(dataSetSchema)(entry)) {
      dataPaths.set(entry.name, ["data", dataIndex]);
      parsedRootData.push(entry);
    }
  }

  const lineage = extendDatasetLineage(parsedRootData);
  const emptyPath: readonly (number | string)[] = [];

  return {
    blockedGroup: false,
    blockedScales: collectBlockedScales(
      compiled.scales,
      lineage.blockedDatasets
    ),
    dataPaths,
    defaultProjection,
    lineage,
    localScales: new Set<string>(),
    origins: new Map(
      (compiled.scales ?? []).map((scale) => [scale.name, scaleOrigin(scale)])
    ),
    path: emptyPath,
    projectionPaths,
    projections,
    raw,
    scalePaths,
    scales,
    scenes: [sceneRoot(view)],
  };
};

/** Runs a validated raw or compiled Vega spec with offline loading and interpreted expressions. */
export const runVega = (
  compiled: Spec,
  raw: boolean,
  sourceSpec: Schema.Json = null
) =>
  Effect.scoped(
    Effect.gen(function* evaluate() {
      let blockedExternal = false;

      const offlineLoader = createOfflineLoader(() => {
        blockedExternal = true;
      });

      let error: SpecLintError | undefined;

      const vegaLogger = logger(
        VegaError,
        "error",
        (_method, _level, [cause]) => {
          error =
            cause instanceof Error &&
            cause.message.startsWith("Unrecognized scheme name:")
              ? new SpecLintError({
                  cause: "Unsupported color scheme",
                  stage: "scheme",
                })
              : evaluationError(cause);
        }
      );

      const view = yield* Effect.acquireRelease(
        Effect.try({
          catch: evaluationError,
          try: () => {
            checkScope(compiled);
            const runtime = parse(compiled, {}, { ast: true });
            const rowBudget = checkRuntime(runtime);

            return createOfflineView(
              runtime,
              {
                expr: boundedInterpreter(),
                loader: offlineLoader,
                logger: vegaLogger,
                renderer: "none",
              },
              rowBudget
            );
          },
        }),
        (instance) =>
          Effect.sync(() => {
            instance.finalize();
          })
      );

      yield* Effect.tryPromise({
        catch: evaluationError,
        try: async () => await view.runAsync(),
      });

      if (error) {
        return yield* error;
      }

      const targets: CompiledTargets = {
        bars: [],
        choropleths: [],
        pieMarks: [],
        unresolvedBarPaths: [],
        verticalTimeSeriesMarks: [],
      };

      collectCompiledTargets(
        compiled,
        buildRootContext(compiled, view, raw),
        targets
      );

      const barByScale = new Map<string, CompiledTargets["bars"][number]>();

      for (const bar of targets.bars) {
        const key = `${bar.axis}:${bar.local}:${bar.scaleName}`;
        const existing = barByScale.get(key);

        if (existing === undefined || (existing.blocked && !bar.blocked)) {
          barByScale.set(key, bar);
        }
      }

      const uniqueBars = [...barByScale.values()];

      const magnitudeBars = yield* pipe(
        uniqueBars,
        Effect.forEach((target) =>
          Effect.gen(function* resolveBar() {
            const domain =
              target.blocked || target.local
                ? null
                : yield* readScaleDomainFromView(view, target.scaleName);

            return {
              axis: target.axis,
              blocked: target.blocked,
              domain,
              markName: target.markName,
              markPath: target.markPath,
              scaleName: target.scaleName,
              scalePath: target.scalePath,
            } satisfies MagnitudeBarCheck;
          })
        )
      );

      return {
        blockedExternal,
        choropleths: targets.choropleths,
        magnitudeBars,
        pieMarks: targets.pieMarks,
        sourceSpec:
          sourceSpec ?? (Schema.is(Schema.Json)(compiled) ? compiled : null),
        unresolvedBarPaths: targets.unresolvedBarPaths,
        verticalTimeSeriesMarks: targets.verticalTimeSeriesMarks,
      } satisfies EvaluatedVegaSpec;
    })
  );

// WARNING: Compiler messages may embed rejected input. Only return fixed descriptions.
const redactCompileError = (cause: unknown) => {
  const category =
    cause instanceof Error
      ? [
          "Invalid field predicate",
          "Invalid month",
          "Unexpected end of input",
          "Invalid specification",
        ].find((prefix) => cause.message.startsWith(prefix))
      : undefined;

  return new SpecLintError({
    cause:
      category === "Invalid specification"
        ? "Invalid specification. Expected a mark or composition."
        : (category ?? "Invalid Vega-Lite input"),
    stage: "compile",
  });
};

/** Compiles and evaluates a Vega-Lite JSON specification offline to inspect realized marks and scales. */
export const evaluateVegaSpec = (source: string) =>
  Effect.gen(function* evalSpec() {
    const topLevelSpec = yield* decodeLenient(
      "vega-lite.raw",
      topLevelSpecFromJson
    )(source);

    const compiled = yield* Effect.try({
      catch: redactCompileError,
      try: () => compile(topLevelSpec, { logger: logger(None) }).spec,
    });

    return yield* runVega(
      compiled,
      false,
      Schema.is(Schema.Json)(topLevelSpec) ? topLevelSpec : null
    );
  });
