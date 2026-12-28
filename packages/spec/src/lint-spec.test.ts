import { afterAll, beforeAll, describe, expect } from "bun:test";

import { effectTest } from "@xvx/core/testing";
import { Effect } from "effect";

import { lintVegaLiteSpec, lintVegaSpec } from "./index.ts";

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
    "keeps cross-document references unresolved after linting their targets",
    Effect.gen(function* references() {
      const lite = lintVegaLiteSpec(
        '{"mark":"point","data":{"values":[{"$ref":"secret.vl.json#/data/values/0"}]}}',
        "other.vl.json"
      );

      const raw = lintVegaSpec(
        '{"data":[{"name":"t","values":[{"$ref":"secret.vg.json#/data/0/values/0"}]}]}',
        "other.vg.json"
      );

      const invalid = [{ ruleId: "invalid-ref", outcome: "failed" }];

      const rejected = {
        stage: "spectral",
        cause: "Invalid Vega specification",
      };

      expect(yield* lite).toMatchObject(invalid);
      expect(yield* Effect.flip(raw)).toMatchObject(rejected);

      yield* lintVegaLiteSpec(
        '{"mark":"point","data":{"values":[{"v":1}]}}',
        "secret.vl.json"
      );
      yield* lintVegaSpec(
        '{"data":[{"name":"t","values":[{"v":1}]}]}',
        "secret.vg.json"
      );

      expect(yield* lite).toMatchObject(invalid);
      expect(yield* Effect.flip(raw)).toMatchObject(rejected);
    })
  );

  effectTest(
    "isolates concurrent and sequential Spectral runs across documents and rulesets",
    Effect.gen(function* isolated() {
      const checks = [
        lintVegaSpec(
          '{"scales":[{"name":"color","range":{"scheme":"turbo"}}]}',
          "a.vg.json"
        ),
        lintVegaSpec("{}", "b.vg.json"),
        lintVegaLiteSpec(
          '{"mark":"point","encoding":{"color":{"field":"v","type":"nominal","scale":{"scheme":{"name":"rainbow"}}}}}',
          "c.vl.json"
        ),
        lintVegaLiteSpec('{"mark":"point"}', "d.vl.json"),
      ];

      const sequential = yield* Effect.all(checks);
      expect(sequential).toMatchObject([
        [{ location: { uri: "a.vg.json", path: "scales.0.range.scheme" } }],
        [],
        [
          {
            location: {
              uri: "c.vl.json",
              path: "encoding.color.scale.scheme.name",
            },
          },
        ],
        [],
      ]);

      const concurrent = yield* Effect.all([...checks, ...checks], {
        concurrency: "unbounded",
      });

      expect(concurrent).toEqual([...sequential, ...sequential]);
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

      const [mixedRes, condMapRes, strokeMapRes, nestedDualRes] =
        yield* Effect.all([
          lintVegaLiteSpec(mixedHconcat, "mixed-hconcat.vl.json"),
          lintVegaLiteSpec(conditionalMercator, "cond-map.vl.json"),
          lintVegaLiteSpec(strokeOnlyMap, "line-map.vl.json"),
          lintVegaLiteSpec(nestedLayerDual, "nested-dual.vl.json"),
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
