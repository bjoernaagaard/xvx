import { decodeLenient } from "@xvx/core";
import { Effect, pipe, Predicate, Schema } from "effect";
import { loader, logger, None, parse, View } from "vega";
import { compile } from "vega-lite";
import type { TopLevelSpec } from "vega-lite";

import { collectCompiledTargets } from "./compiled-marks.ts";
import type { CompiledTargets } from "./compiled-marks.ts";
import {
  collectScaleDatasets,
  dataSetSchema,
  extendDatasetLineage,
} from "./dataset-lineage.ts";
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

const createOfflineLoader = () => {
  const instance = loader();

  instance.file = async () =>
    await Promise.try(() => failExternal("local file"));
  instance.http = async () =>
    await Promise.try(() => failExternal("remote HTTP"));
  instance.load = async () =>
    await Promise.try(() => failExternal("external URL"));

  return instance;
};

const createCapturingLogger = (errors: string[]) => {
  const base = logger(None);

  base.error = (...args: readonly unknown[]) => {
    errors.push(args.map(String).join(" "));

    return base;
  };

  return base;
};

const compileAndRun = (specObject: TopLevelSpec) =>
  Effect.gen(function* runVega() {
    const compiled = yield* Effect.try({
      catch: (cause) => new SpecLintError({ cause, stage: "compile" }),
      try: () => compile(specObject).spec,
    });

    const runtimeErrors: string[] = [];
    const offlineLoader = createOfflineLoader();
    const vegaLogger = createCapturingLogger(runtimeErrors);

    const view = yield* Effect.acquireRelease(
      Effect.tryPromise({
        catch: (cause) => new SpecLintError({ cause, stage: "evaluate" }),
        try: async () => {
          const runtime = parse(compiled);

          const instance = new View(runtime, {
            loader: offlineLoader,
            logger: vegaLogger,
            renderer: "none",
          });

          await instance.runAsync();

          return instance;
        },
      }),
      (instance) =>
        Effect.sync(() => {
          instance.finalize();
        })
    );

    if (runtimeErrors.length > 0) {
      return yield* new SpecLintError({
        cause: runtimeErrors.join("; "),
        stage: "evaluate",
      });
    }

    const rootScales = new Map<string, string>();

    for (const scale of compiled.scales ?? []) {
      rootScales.set(scale.name, scale.type ?? "linear");
    }

    const rootProjections = new Map<string, string>();

    for (const proj of compiled.projections ?? []) {
      if (Predicate.isString(proj.type)) {
        rootProjections.set(proj.name, proj.type);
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
        lineage: rootLineage,
        projections: rootProjections,
        scaleDatasets: rootScaleDatasets,
        scales: rootScales,
      },
      targets
    );

    const barByScale = new Map<
      string,
      {
        readonly axis: "x" | "y";
        readonly blocked: boolean;
        readonly scaleName: string;
      }
    >();

    for (const bar of targets.bars) {
      const key = `${bar.axis}:${bar.scaleName}`;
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
          const domain = target.blocked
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
          sliceCount: arc.blocked ? null : readDataRowCount(view, arc.dataName),
        }) satisfies RealizedPieMark
    );

    return {
      hasMercatorChoropleth: targets.hasMercatorChoropleth,
      hasQuantitativeChoropleth: targets.hasQuantitativeChoropleth,
      hasUnresolvedBarMark: targets.hasUnresolvedBarMark,
      magnitudeBars,
      pieMarks,
      verticalTimeSeriesMarks: targets.verticalTimeSeriesMarks,
    } satisfies EvaluatedVegaSpec;
  });

/** Compiles and evaluates a Vega-Lite JSON specification offline to inspect realized marks and scales. */
export const evaluateVegaSpec = (source: string) =>
  Effect.gen(function* evalSpec() {
    const topLevelSpec = yield* decodeLenient(
      "vega-lite.raw",
      topLevelSpecFromJson
    )(source);

    return yield* Effect.scoped(compileAndRun(topLevelSpec));
  });
