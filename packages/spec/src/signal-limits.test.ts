import { describe, expect } from "bun:test";

import { effectTest } from "@xvx/core/testing";
import { Effect } from "effect";
import type { Schema } from "effect";

import { lintVegaLiteSpec, lintVegaSpec } from "./index.ts";

const raw = (spec: Schema.JsonObject) =>
  lintVegaSpec(JSON.stringify(spec), "signals.vg.json");

const lite = (encoding: Schema.JsonObject, n?: number) =>
  lintVegaLiteSpec(
    JSON.stringify({
      data: {
        values: [
          { c: "A", v: 35, g: "p" },
          { c: "B", v: 38, g: "q" },
        ],
      },
      mark: "bar",
      params: n === undefined ? undefined : [{ name: "n", value: n }],
      encoding,
    }),
    "signals.vl.json"
  );

const x = { field: "c", type: "nominal" };
const y = { field: "v", type: "quantitative", scale: { domain: [34, 42] } };
const truncated = { ruleId: "chart/bar-zero-baseline", outcome: "failed" };

const incomplete = {
  ruleId: "spec/incomplete-evaluation",
  outcome: "cantTell",
};

describe("resolved Vega parameters", () => {
  effectTest(
    "keeps truncated bars in wrapped facets with and without explicit columns",
    Effect.gen(function* facets() {
      const field = { field: "g", type: "nominal" };

      for (const facet of [{ ...field, columns: 2 }, field]) {
        const result = yield* lite({ x, y, facet });
        expect(result).toMatchObject([truncated]);
      }
    })
  );

  effectTest(
    "evaluates bounded axis expressions on Vega-Lite bars",
    Effect.gen(function* ticks() {
      const encoding = { x, y: { ...y, axis: { tickCount: { expr: "n" } } } };
      const small = yield* lite(encoding, 5);
      expect(small).toMatchObject([truncated]);
      const huge = yield* lite(encoding, 100_000_000);
      expect(huge).toMatchObject([incomplete]);
    })
  );

  effectTest(
    "checks resolved axis and legend tick counts before generating entries",
    Effect.gen(function* guides() {
      const tickCount = { signal: "n" };

      for (const guide of [
        { axes: [{ orient: "left", scale: "q", tickCount }] },
        { legends: [{ fill: "q", tickCount }] },
      ]) {
        const check = (value: number) =>
          raw({
            signals: [{ name: "n", value }],
            scales: [
              {
                name: "q",
                domain: [0, 1],
                range: "legends" in guide ? ["red", "blue"] : "height",
              },
            ],
            ...guide,
          });

        const small = yield* check(5);
        expect(small).toEqual([]);
        const oversized = yield* check(50_001);
        expect(oversized).toMatchObject([incomplete]);
        const large = yield* check(100_000_000);
        expect(large).toMatchObject([incomplete]);
      }
    })
  );

  effectTest(
    "checks finite resolved sequence bounds and shares the row budget across transforms",
    Effect.gen(function* sequences() {
      const sequence = {
        type: "sequence",
        start: { signal: "a" },
        stop: { signal: "b" },
        step: { signal: "s" },
      };

      const check = (b: number, step: string, count = 1) =>
        raw({
          signals: [
            { name: "a", value: 0 },
            { name: "b", value: b },
            { name: "s", update: step },
          ],
          data: Array.from({ length: count }, (_, i) => ({
            name: `t${i}`,
            transform: [sequence],
          })),
        });

      const small = yield* check(60_000, "2");
      expect(small).toEqual([]);

      for (const spec of [
        check(50_001, "1"),
        check(30_000, "1", 2),
        check(10, "0"),
        check(10, "1/0"),
      ]) {
        const result = yield* spec;
        expect(result).toMatchObject([incomplete]);
      }
    })
  );
});
