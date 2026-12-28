import { afterAll, beforeAll, describe, expect } from "bun:test";

import { effectTest } from "@xvx/core/testing";
import { Effect, Exit } from "effect";

import { lintVegaLiteSpec } from "./lint-spec.ts";

let hitCount = 0;
let serverUrl = "";
const localFilePath = new URL("../package.json", import.meta.url).pathname;
let server: ReturnType<typeof Bun.serve> | undefined;

beforeAll(() => {
  server = Bun.serve({
    fetch: () => {
      hitCount += 1;

      return Response.json([{ a: "A", b: 35 }]);
    },
    hostname: "127.0.0.1",
    port: 0,
  });

  serverUrl = `http://127.0.0.1:${server.port}/data.json`;
});

afterAll(async () => {
  if (server !== undefined) {
    await server.stop(true);
  }
});

describe("lintVegaLiteSpec", () => {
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
    "scopes blocked external data per view, preserves nested dual-y paths, and distinguishes conditional Mercator fills from LineString maps",
    Effect.gen(function* checkScopedLineageAndMaps() {
      const mixedHconcat = JSON.stringify({
        hconcat: [
          {
            data: { url: serverUrl },
            encoding: {
              x: { field: "a", type: "quantitative" },
              y: { field: "b", type: "quantitative" },
            },
            mark: "point",
          },
          {
            data: {
              values: [
                { a: "A", b: 35 },
                { a: "B", b: 39 },
              ],
            },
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
        ],
      });

      const conditionalMercator = JSON.stringify({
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
              properties: { v: 1 },
              type: "Feature",
            },
          ],
        },
        encoding: {
          fill: {
            condition: { test: "datum.properties.v > 0", value: "#cc0000" },
            value: "#0072b2",
          },
        },
        mark: "geoshape",
        projection: { type: "mercator" },
      });

      const strokeOnlyMap = JSON.stringify({
        data: {
          values: [
            {
              geometry: {
                coordinates: [
                  [0, 0],
                  [1, 1],
                ],
                type: "LineString",
              },
              properties: { flow: 10 },
              type: "Feature",
            },
          ],
        },
        encoding: {
          stroke: { field: "properties.flow", type: "quantitative" },
        },
        mark: { fill: null, type: "geoshape" },
        projection: { type: "mercator" },
      });

      const nestedLayerDual = JSON.stringify(
        {
          data: { values: [{ a: 1, b: 2, t: 1 }] },
          layer: [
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
        },
        null,
        2
      );

      const facetedInlinePie = JSON.stringify({
        data: {
          values: [
            { cat: "A", g: "1", v: 10 },
            { cat: "B", g: "1", v: 20 },
          ],
        },
        facet: { field: "g", type: "nominal" },
        spec: {
          encoding: {
            color: { field: "cat", type: "nominal" },
            theta: { field: "v", type: "quantitative" },
          },
          mark: "arc",
        },
      });

      const [mixedRes, condMapRes, strokeMapRes, nestedDualRes, facPieRes] =
        yield* Effect.all([
          lintVegaLiteSpec(mixedHconcat, "mixed-hconcat.vl.json"),
          lintVegaLiteSpec(conditionalMercator, "cond-map.vl.json"),
          lintVegaLiteSpec(strokeOnlyMap, "line-map.vl.json"),
          lintVegaLiteSpec(nestedLayerDual, "nested-dual.vl.json"),
          lintVegaLiteSpec(facetedInlinePie, "fac-pie.vl.json"),
        ]);

      expect(
        mixedRes.some(
          (item) =>
            item.ruleId === "chart/bar-zero-baseline" &&
            item.outcome === "failed"
        )
      ).toBe(true);
      expect(
        condMapRes.some((item) => item.ruleId === "map/no-mercator-choropleth")
      ).toBe(true);
      expect(
        strokeMapRes.some(
          (item) => item.ruleId === "map/no-mercator-choropleth"
        )
      ).toBe(false);

      const nestedHit = nestedDualRes.find(
        (item) => item.ruleId === "chart/no-dual-y-axis"
      );

      expect(nestedHit?.location.line).toBeGreaterThan(1);
      expect(nestedHit?.location.path).toContain("layer.0.resolve.scale.y");
      expect(
        facPieRes.some(
          (item) =>
            item.ruleId === "chart/no-pie-high-cardinality" &&
            item.outcome === "cantTell" &&
            !item.message.includes("external data URL")
        )
      ).toBe(true);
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
    "blocks remote HTTP and local file data.url loads offline and emits cantTell for bars and pies",
    Effect.gen(function* checkOfflineSpecIsolation() {
      const startHits = hitCount;

      const remoteBar = JSON.stringify({
        data: { url: serverUrl },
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

      const localBar = JSON.stringify({
        data: { url: localFilePath },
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

      const remotePie = JSON.stringify({
        data: { url: serverUrl },
        encoding: {
          color: { field: "a", type: "nominal" },
          theta: { field: "b", type: "quantitative" },
        },
        mark: "arc",
      });

      const [remoteRes, localRes, pieRes] = yield* Effect.all([
        lintVegaLiteSpec(remoteBar, "remote.vl.json"),
        lintVegaLiteSpec(localBar, "local.vl.json"),
        lintVegaLiteSpec(remotePie, "remote-pie.vl.json"),
      ]);

      expect(hitCount).toBe(startHits);
      expect(
        remoteRes.some(
          (item) =>
            item.ruleId === "chart/bar-zero-baseline" &&
            item.outcome === "cantTell"
        )
      ).toBe(true);
      expect(
        localRes.some(
          (item) =>
            item.ruleId === "chart/bar-zero-baseline" &&
            item.outcome === "cantTell"
        )
      ).toBe(true);
      expect(
        pieRes.some(
          (item) =>
            item.ruleId === "chart/no-pie-high-cardinality" &&
            item.outcome === "cantTell"
        )
      ).toBe(true);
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

  effectTest(
    "preserves facet, lookup, and layer-order lineage and ignores stroke-only Mercator opacity",
    Effect.gen(function* checkFacetLookupAndLayerOrder() {
      const facetedNormalizedBar = JSON.stringify({
        data: {
          values: [
            { a: "A", b: 35, g: "P1", s: "X" },
            { a: "A", b: 65, g: "P1", s: "Y" },
          ],
        },
        encoding: {
          color: { field: "s", type: "nominal" },
          column: { field: "g", type: "nominal" },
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

      const facetedExternalPie = JSON.stringify({
        data: { url: serverUrl },
        facet: { field: "g", type: "nominal" },
        spec: {
          encoding: {
            color: { field: "a", type: "nominal" },
            theta: { field: "b", type: "quantitative" },
          },
          mark: "arc",
        },
      });

      const externalLookupPie = JSON.stringify({
        data: { values: [{ id: "A" }, { id: "B" }] },
        encoding: {
          color: { field: "id", type: "nominal" },
          theta: { field: "val", type: "quantitative" },
        },
        mark: "arc",
        transform: [
          {
            from: {
              data: { url: serverUrl },
              fields: ["val"],
              key: "id",
            },
            lookup: "id",
          },
        ],
      });

      const externalFirstLayer = JSON.stringify({
        layer: [
          {
            data: { url: serverUrl },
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
            data: {
              values: [
                { a: "A", b: 35 },
                { a: "B", b: 39 },
              ],
            },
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
        ],
      });

      const strokeOpacityMap = JSON.stringify({
        data: {
          values: [
            {
              geometry: {
                coordinates: [
                  [0, 0],
                  [1, 1],
                ],
                type: "LineString",
              },
              properties: { flow: 10 },
              type: "Feature",
            },
          ],
        },
        encoding: {
          opacity: { field: "properties.flow", type: "quantitative" },
          stroke: { value: "#111111" },
        },
        mark: { fill: "rgba(0, 0, 0, 0)", type: "geoshape" },
        projection: { type: "mercator" },
      });

      const [facBarRes, facExtPieRes, lookupPieRes, extFirstRes, strokeOpRes] =
        yield* Effect.all([
          lintVegaLiteSpec(facetedNormalizedBar, "fac-norm-bar.vl.json"),
          lintVegaLiteSpec(facetedExternalPie, "fac-ext-pie.vl.json"),
          lintVegaLiteSpec(externalLookupPie, "lookup-pie.vl.json"),
          lintVegaLiteSpec(externalFirstLayer, "ext-first.vl.json"),
          lintVegaLiteSpec(strokeOpacityMap, "stroke-opacity-map.vl.json"),
        ]);

      expect(
        facBarRes.some(
          (item) =>
            item.ruleId === "chart/bar-zero-baseline" &&
            item.outcome === "failed"
        )
      ).toBe(true);
      expect(
        facExtPieRes.some(
          (item) =>
            item.ruleId === "chart/no-pie-high-cardinality" &&
            item.outcome === "cantTell" &&
            item.message.includes("external data URL")
        )
      ).toBe(true);
      expect(
        lookupPieRes.some(
          (item) =>
            item.ruleId === "chart/no-pie-high-cardinality" &&
            item.outcome === "cantTell"
        )
      ).toBe(true);
      expect(
        extFirstRes.some(
          (item) =>
            item.ruleId === "chart/bar-zero-baseline" &&
            item.outcome === "failed"
        )
      ).toBe(true);
      expect(
        strokeOpRes.some((item) => item.ruleId === "map/no-mercator-choropleth")
      ).toBe(false);
    })
  );
});
