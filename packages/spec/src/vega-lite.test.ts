import { describe, expect } from "bun:test";

import { effectTest } from "@xvx/core/testing";
import { Effect, Exit } from "effect";

import { lintVegaLiteSpec } from "./lint-spec.ts";

describe("lintVegaLiteSpec", () => {
  effectTest(
    "checks stroke palettes in composed views but skips chart-like data and metadata",
    Effect.gen(function* strokePalette() {
      const stroke = {
        field: "series",
        scale: { range: ["#112233", "#112233"] },
        type: "nominal",
      };

      const inert = {
        encoding: { stroke, color: { scale: { scheme: "rainbow" } } },
        layer: [{ mark: "point" }, { mark: "line" }],
        resolve: { scale: { y: "independent" } },
      };

      const spec = {
        data: { values: [{ series: "A", ...inert }, { series: "B" }] },
        datasets: { other: [inert] },
        hconcat: [{ mark: "point", encoding: { stroke } }],
        usermeta: { spec: inert },
      };

      const results = yield* lintVegaLiteSpec(JSON.stringify(spec), "a.json");

      expect(results.map((item) => item.location.path)).toEqual([
        "hconcat.0.encoding.stroke",
      ]);
      expect(results[0]?.ruleId).toBe("color/palette-cvd-distinguishable");
    })
  );

  effectTest(
    "flags truncated bar charts including conditional color, bin_total field name, unstacked, and layered bars",
    Effect.gen(function* checkTruncatedBars() {
      const conditionalBar = JSON.stringify({
        data: {
          values: [
            { a: "A", bin_total: 35 },
            { a: "B", bin_total: 39.6 },
          ],
        },
        encoding: {
          color: {
            condition: { test: "datum.bin_total > 37", value: "#cc0000" },
            value: "#0072b2",
          },
          x: { field: "a", type: "nominal" },
          y: {
            field: "bin_total",
            scale: { domain: [34, 40] },
            type: "quantitative",
          },
        },
        mark: "bar",
      });

      const unstacked = JSON.stringify({
        data: {
          values: [
            { a: "A", b: 35 },
            { a: "B", b: 39.6 },
          ],
        },
        encoding: {
          x: { field: "a", type: "nominal" },
          y: {
            field: "b",
            scale: { zero: false },
            stack: null,
            type: "quantitative",
          },
        },
        mark: "bar",
      });

      const layered = JSON.stringify({
        data: {
          values: [
            { a: "A", b: 35 },
            { a: "B", b: 39.6 },
          ],
        },
        layer: [
          {
            encoding: {
              x: { field: "a", type: "nominal" },
              y: {
                field: "b",
                scale: { domain: [34, 40] },
                type: "quantitative",
              },
            },
            mark: "bar",
          },
          {
            encoding: { y: { datum: 37 } },
            mark: "rule",
          },
        ],
      });

      const normalizedStack = JSON.stringify({
        data: {
          values: [
            { a: "A", b: 35, g: "X" },
            { a: "A", b: 65, g: "Y" },
          ],
        },
        encoding: {
          color: { field: "g", type: "nominal" },
          x: { field: "a", type: "nominal" },
          y: {
            field: "b",
            scale: { domain: [0.5, 1] },
            stack: "normalize",
            type: "quantitative",
          },
        },
        mark: "bar",
      });

      const [condRes, unstackedRes, layeredRes, normRes] = yield* Effect.all([
        lintVegaLiteSpec(conditionalBar, "cond.vl.json"),
        lintVegaLiteSpec(unstacked, "unstacked.vl.json"),
        lintVegaLiteSpec(layered, "layered.vl.json"),
        lintVegaLiteSpec(normalizedStack, "norm.vl.json"),
      ]);

      for (const res of [condRes, unstackedRes, layeredRes, normRes]) {
        expect(
          res.some(
            (item) =>
              item.ruleId === "chart/bar-zero-baseline" &&
              item.outcome === "failed"
          )
        ).toBe(true);
      }
    })
  );

  effectTest(
    "passes binned histogram, Gantt task_start/task_end range bar, mixed-sign bar, scale:null, and object viridis scheme",
    Effect.gen(function* checkAdversarialCleanSpecs() {
      const histogram = JSON.stringify({
        data: { values: [{ v: 35 }, { v: 35.4 }, { v: 36 }] },
        encoding: {
          x: { bin: true, field: "v" },
          y: { aggregate: "count" },
        },
        mark: "bar",
      });

      const ganttBar = JSON.stringify({
        data: {
          values: [
            { task: "A", task_end: 40, task_start: 34 },
            { task: "B", task_end: 42, task_start: 36 },
          ],
        },
        encoding: {
          x: {
            field: "task_start",
            scale: { zero: false },
            type: "quantitative",
          },
          x2: { field: "task_end" },
          y: { field: "task", type: "nominal" },
        },
        mark: "bar",
      });

      const mixedSign = JSON.stringify({
        data: {
          values: [
            { a: "Loss", b: -5 },
            { a: "Gain", b: 10 },
          ],
        },
        encoding: {
          x: { field: "a", type: "nominal" },
          y: {
            field: "b",
            scale: { zero: false },
            stack: null,
            type: "quantitative",
          },
        },
        mark: "bar",
      });

      const objectSchemeAndNullScale = JSON.stringify({
        data: {
          values: [
            { scale: { scheme: "rainbow" }, t: 1, v: 35 },
            { scale: { scheme: "rainbow" }, t: 2, v: 39.6 },
          ],
        },
        encoding: {
          color: {
            field: "v",
            scale: {
              range: ["#cc3311", "#228833"],
              scheme: { name: "viridis" },
            },
            type: "quantitative",
          },
          x: { field: "t", scale: null, type: "quantitative" },
          y: { field: "v", scale: { domain: [34, 40] }, type: "quantitative" },
        },
        mark: "line",
      });

      const results = yield* Effect.all([
        lintVegaLiteSpec(histogram, "hist.vl.json"),
        lintVegaLiteSpec(ganttBar, "gantt.vl.json"),
        lintVegaLiteSpec(mixedSign, "mixed.vl.json"),
        lintVegaLiteSpec(objectSchemeAndNullScale, "clean.vl.json"),
      ]);

      for (const diagnostics of results) {
        expect(diagnostics).toHaveLength(0);
      }
    })
  );

  effectTest(
    "fails with SpecLintError when a Vega calculation transform throws at runtime",
    Effect.gen(function* checkVegaRuntimeError() {
      const brokenTransform = JSON.stringify({
        data: { values: [{ a: null, b: 10 }] },
        encoding: {
          x: { field: "a", type: "nominal" },
          y: { field: "bad", type: "quantitative" },
        },
        mark: "bar",
        transform: [{ as: "bad", calculate: "datum.a.missing.prop" }],
      });

      const exit = yield* Effect.exit(
        lintVegaLiteSpec(brokenTransform, "broken.vl.json")
      );

      expect(Exit.isFailure(exit)).toBe(true);
    })
  );

  effectTest(
    "flags object/uppercase rainbow schemes, fill CVD palettes, nested dual-y, faceted Mercator maps, inherited vertical time-series, and independent facets",
    Effect.gen(function* checkDiverseSynthesizedRules() {
      const objectRainbow = JSON.stringify(
        {
          data: {
            values: [
              { x: 1, y: 2, z: 10 },
              { x: 2, y: 3, z: 20 },
            ],
          },
          encoding: {
            color: {
              field: "z",
              scale: { scheme: { name: "Rainbow" } },
              type: "quantitative",
            },
            x: { field: "x", type: "quantitative" },
            y: { field: "y", type: "quantitative" },
          },
          mark: "point",
        },
        null,
        2
      );

      const nestedDualAxis = JSON.stringify({
        data: { values: [{ a: 1, b: 2, t: 1 }] },
        hconcat: [
          {
            layer: [
              {
                encoding: {
                  x: { field: "t", type: "quantitative" },
                  y: { field: "a", type: "quantitative" },
                },
                mark: "line",
              },
              {
                encoding: {
                  x: { field: "t", type: "quantitative" },
                  y: { field: "b", type: "quantitative" },
                },
                mark: "line",
              },
            ],
            resolve: { scale: { y: "independent" } },
          },
        ],
      });

      const fillCvdPie = JSON.stringify({
        data: {
          values: [
            { cat: "A", v: 10 },
            { cat: "B", v: 15 },
            { cat: "C", v: 20 },
            { cat: "D", v: 12 },
            { cat: "E", v: 8 },
            { cat: "F", v: 5 },
          ],
        },
        encoding: {
          fill: {
            field: "cat",
            scale: { range: ["#cc3311", "#228833"] },
            type: "nominal",
          },
          theta: { field: "v", type: "quantitative" },
        },
        mark: "arc",
      });

      const filteredPie = JSON.stringify({
        data: {
          values: [
            { cat: "A", v: 10 },
            { cat: "B", v: 15 },
            { cat: "C", v: 20 },
            { cat: "D", v: 2 },
            { cat: "E", v: 1 },
            { cat: "F", v: 1 },
          ],
        },
        encoding: {
          color: { field: "cat", type: "nominal" },
          theta: { field: "v", type: "quantitative" },
        },
        mark: "arc",
        transform: [{ filter: "datum.v >= 10" }],
      });

      const plainBasemap = JSON.stringify({
        data: {
          values: [
            {
              geometry: {
                coordinates: [
                  [
                    [0, 0],
                    [1, 0],
                    [1, 1],
                    [0, 0],
                  ],
                ],
                type: "Polygon",
              },
              type: "Feature",
            },
          ],
        },
        mark: "geoshape",
        projection: { type: "mercator" },
      });

      const facetedChoropleth = JSON.stringify({
        data: {
          values: [
            {
              g: "North",
              geometry: {
                coordinates: [
                  [
                    [0, 0],
                    [1, 0],
                    [1, 1],
                    [0, 0],
                  ],
                ],
                type: "Polygon",
              },
              properties: { value: 42 },
              type: "Feature",
            },
          ],
        },
        facet: { field: "g", type: "nominal" },
        spec: {
          encoding: {
            color: { field: "properties.value", type: "quantitative" },
          },
          mark: "geoshape",
          projection: { type: "mercator" },
        },
      });

      const inheritedVerticalTime = JSON.stringify({
        data: {
          values: [
            { d: "2026-01-01", v: 10 },
            { d: "2026-02-01", v: 20 },
          ],
        },
        encoding: {
          x: { field: "v", type: "quantitative" },
          y: { field: "d", type: "temporal" },
        },
        layer: [{ mark: "line" }],
      });

      const facetSpec = JSON.stringify({
        data: {
          values: [
            { g: "A", x: 1, y: 10 },
            { g: "B", x: 1, y: 100 },
          ],
        },
        encoding: {
          column: { field: "g", type: "nominal" },
          x: { field: "x", type: "quantitative" },
          y: { field: "y", type: "quantitative" },
        },
        mark: "point",
        resolve: { scale: { y: "independent" } },
      });

      const [
        rainbowRes,
        dualRes,
        pieRes,
        filteredPieRes,
        basemapRes,
        mapRes,
        timeRes,
        facetRes,
      ] = yield* Effect.all([
        lintVegaLiteSpec(objectRainbow, "rainbow.vl.json"),
        lintVegaLiteSpec(nestedDualAxis, "dual.vl.json"),
        lintVegaLiteSpec(fillCvdPie, "pie.vl.json"),
        lintVegaLiteSpec(filteredPie, "filtered-pie.vl.json"),
        lintVegaLiteSpec(plainBasemap, "basemap.vl.json"),
        lintVegaLiteSpec(facetedChoropleth, "map.vl.json"),
        lintVegaLiteSpec(inheritedVerticalTime, "time.vl.json"),
        lintVegaLiteSpec(facetSpec, "facet.vl.json"),
      ]);

      const rainbowHit = rainbowRes.find(
        (item) => item.ruleId === "color/no-rainbow-palette"
      );

      expect(rainbowHit?.location.line).toBeGreaterThan(1);
      expect(
        dualRes.some((item) => item.ruleId === "chart/no-dual-y-axis")
      ).toBe(true);
      expect(
        pieRes.some(
          (item) =>
            item.ruleId === "chart/no-pie-high-cardinality" &&
            item.message.includes("6 slices")
        )
      ).toBe(true);
      expect(
        pieRes.some(
          (item) =>
            item.ruleId === "color/palette-cvd-distinguishable" &&
            item.message.includes("deltaE2000=")
        )
      ).toBe(true);
      expect(filteredPieRes).toHaveLength(0);
      expect(basemapRes).toHaveLength(0);
      expect(
        mapRes.some((item) => item.ruleId === "map/no-mercator-choropleth")
      ).toBe(true);
      expect(
        mapRes.some(
          (item) =>
            item.ruleId === "map/choropleth-normalized" &&
            item.outcome === "cantTell"
        )
      ).toBe(true);
      expect(
        timeRes.some(
          (item) => item.ruleId === "timeseries/temporal-axis-orientation"
        )
      ).toBe(true);
      expect(
        facetRes.some(
          (item) => item.ruleId === "multiples/consistent-facet-scales"
        )
      ).toBe(true);
    })
  );
});
