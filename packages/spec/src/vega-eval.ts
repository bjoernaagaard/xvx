import { decodeLenient } from "@xvx/core";
import { Effect, pipe, Predicate, Schema } from "effect";
import { loader, logger, None, parse, View } from "vega";
import type { Spec } from "vega";
import { compile } from "vega-lite";
import type { TopLevelSpec } from "vega-lite";

import { collectCompiledTargets } from "./compiled-marks.ts";
import type { CompiledTargets } from "./compiled-marks.ts";
import {
  collectScaleDatasets,
  dataSetSchema,
  extendDatasetLineage,
} from "./dataset-lineage.ts";
import { boundedInterpreter, checkRuntime } from "./evaluation-limits.ts";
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
  readonly scaleName: string;
}

export interface RealizedPieMark {
  readonly blocked: boolean;
  readonly sliceCount: number | null;
}

export interface EvaluatedVegaSpec {
  readonly blockedExternal: boolean;
  readonly hasMercatorChoropleth: boolean;
  readonly hasQuantitativeChoropleth: boolean;
  readonly hasUnresolvedBarMark: boolean;
  readonly magnitudeBars: readonly MagnitudeBarCheck[];
  readonly pieMarks: readonly RealizedPieMark[];
  readonly verticalTimeSeriesMarks: readonly ("area" | "line")[];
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
    catch: () => new SpecLintError({ cause: scaleName, stage: "evaluate" }),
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

      return [Math.min(...nums), Math.max(...nums)] as const;
    },
  }).pipe(
    Effect.flatMap((pair) =>
      pair === null
        ? Effect.succeed(null)
        : decodeLenient("vega.domain", numericPairSchema)(pair)
    ),
    Effect.orElseSucceed(() => null)
  );

const readDataRowCount = (view: View, dataName: string) => {
  try {
    const rows: unknown = view.data(dataName);

    return Array.isArray(rows) ? rows.length : null;
  } catch {
    return null;
  }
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

const evaluationError = (cause: unknown) =>
  cause instanceof SpecLintError
    ? cause
    : new SpecLintError({ cause: "Vega evaluation failed", stage: "evaluate" });

/** Runs a validated raw or compiled Vega spec with offline loading and interpreted expressions. */
export const runVega = (compiled: Spec, raw: boolean) =>
  Effect.scoped(
    Effect.gen(function* evaluate() {
      let blockedExternal = false;

      const offlineLoader = createOfflineLoader(() => {
        blockedExternal = true;
      });

      const vegaLogger = logger(None);
      let error: SpecLintError | undefined;
      vegaLogger.error = (cause: unknown) => {
        error =
          cause instanceof Error &&
          cause.message.startsWith("Unrecognized scheme name:")
            ? new SpecLintError({
                cause: "Unsupported color scheme",
                stage: "scheme",
              })
            : evaluationError(cause);

        return vegaLogger;
      };

      const view = yield* Effect.acquireRelease(
        Effect.try({
          catch: evaluationError,
          try: () => {
            const runtime = parse(compiled, {}, { ast: true });
            checkRuntime(runtime);

            return new View(runtime, {
              expr: boundedInterpreter(),
              loader: offlineLoader,
              logger: vegaLogger,
              renderer: "none",
            });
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

      const rootScales = new Map<string, string>();

      for (const scale of compiled.scales ?? []) {
        rootScales.set(scale.name, scale.type ?? "linear");
      }

      const rootProjections = new Map<string, string>();

      for (const proj of compiled.projections ?? []) {
        const type =
          proj.type ?? compiled.config?.projection?.type ?? "mercator";

        if (Predicate.isString(type)) {
          rootProjections.set(proj.name, type.toLowerCase());
        }
      }

      const parsedRootData = (compiled.data ?? []).filter((entry) =>
        Schema.is(dataSetSchema)(entry)
      );

      const rootLineage = extendDatasetLineage(parsedRootData);
      const rootScaleDatasets = collectScaleDatasets(compiled.scales);

      const targets: CompiledTargets = {
        arcMarks: [],
        bars: [],
        hasMercatorChoropleth: false,
        hasQuantitativeChoropleth: false,
        hasUnresolvedBarMark: false,
        verticalTimeSeriesMarks: [],
      };

      collectCompiledTargets(
        compiled.marks ?? [],
        {
          raw,
          lineage: rootLineage,
          localData: new Set(),
          localScales: new Set(),
          projections: rootProjections,
          scaleDatasets: rootScaleDatasets,
          scales: rootScales,
        },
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
              scaleName: target.scaleName,
            } satisfies MagnitudeBarCheck;
          })
        )
      );

      const pieMarks = targets.arcMarks.map(
        (arc) =>
          ({
            blocked: arc.blocked,
            sliceCount:
              arc.blocked || arc.local
                ? null
                : readDataRowCount(view, arc.dataName),
          }) satisfies RealizedPieMark
      );

      return {
        blockedExternal,
        hasMercatorChoropleth: targets.hasMercatorChoropleth,
        hasQuantitativeChoropleth: targets.hasQuantitativeChoropleth,
        hasUnresolvedBarMark: targets.hasUnresolvedBarMark,
        magnitudeBars,
        pieMarks,
        verticalTimeSeriesMarks: targets.verticalTimeSeriesMarks,
      } satisfies EvaluatedVegaSpec;
    })
  );

/** Compiles and evaluates a Vega-Lite JSON specification offline to inspect realized marks and scales. */
export const evaluateVegaSpec = (source: string) =>
  Effect.gen(function* evalSpec() {
    const topLevelSpec = yield* decodeLenient(
      "vega-lite.raw",
      topLevelSpecFromJson
    )(source);

    const compiled = yield* Effect.try({
      catch: (cause) => new SpecLintError({ cause, stage: "compile" }),
      try: () => compile(topLevelSpec, { logger: logger(None) }).spec,
    });

    return yield* runVega(compiled, false);
  });
