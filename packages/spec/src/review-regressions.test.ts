import { describe, expect } from "bun:test";

import { effectTest } from "@xvx/core/testing";
import { Effect } from "effect";
import { compile } from "vega-lite";
import type { TopLevelSpec } from "vega-lite";

import { lintVegaLiteSpec, lintVegaSpec } from "./index.ts";

const rows = [
  { k: "A", v: 36, w: 800, t: "2025-01-01" },
  { k: "B", v: 42, w: 200, t: "2025-01-02" },
];

const polygons = [0, 60].map((lat, index) => ({
  geometry: {
    coordinates: [
      [
        [0, lat],
        [0, lat + 5],
        [5, lat + 5],
        [5, lat],
        [0, lat],
      ],
    ],
    type: "Polygon",
  },
  properties: { total: 50 + index * 50 },
  type: "Feature",
}));

describe("spec review regressions", () => {
  effectTest(
    "catches truncated binned count axes while ignoring constant datum intervals",
    Effect.gen(function* checkBars() {
      const binned = JSON.stringify({
        data: { values: [{ v: 36 }, { v: 42 }, { v: 42 }] },
        encoding: {
          x: { bin: true, field: "v", type: "quantitative" },
          y: {
            aggregate: "count",
            scale: { domain: [0.5, 2] },
            type: "quantitative",
          },
        },
        mark: "bar",
      });

      const datumInterval = JSON.stringify({
        data: { values: rows },
        encoding: {
          x: { field: "k", type: "nominal" },
          y: {
            field: "v",
            scale: { domain: [34, 42], nice: false },
            type: "quantitative",
          },
          y2: { datum: 35 },
        },
        mark: "bar",
      });

      const [binnedRes, datumRes] = yield* Effect.all([
        lintVegaLiteSpec(binned, "binned.vl.json"),
        lintVegaLiteSpec(datumInterval, "datum.vl.json"),
      ]);

      expect(binnedRes).toMatchObject([
        {
          location: { path: "encoding.y.scale" },
          outcome: "failed",
          ruleId: "chart/bar-zero-baseline",
        },
      ]);
      expect(datumRes).toEqual([]);
    })
  );

  effectTest(
    "skips GeoJSON point geoshapes, single-y dual layers, concentric rings, zero-angle slices, and inert payloads while catching stroke palettes and nested raw dual axes",
    Effect.gen(function* checkApplicabilityAndPaths() {
      const pointMap = JSON.stringify({
        data: {
          values: [
            {
              geometry: { coordinates: [0, 0], type: "Point" },
              properties: { total: 50 },
              type: "Feature",
            },
            {
              geometry: { coordinates: [0, 60], type: "Point" },
              properties: { total: 100 },
              type: "Feature",
            },
          ],
        },
        encoding: {
          color: { field: "properties.total", type: "quantitative" },
        },
        mark: "geoshape",
        projection: { type: "mercator" },
      });

      const dualOneY = JSON.stringify({
        data: { values: rows },
        layer: [
          {
            encoding: {
              x: { field: "t", type: "temporal" },
              y: { field: "v", type: "quantitative" },
            },
            mark: "line",
          },
          {
            encoding: { x: { field: "t", type: "temporal" }, y: { value: 40 } },
            mark: "rule",
          },
        ],
        resolve: { scale: { y: "independent" } },
      });

      const radialRings = JSON.stringify({
        data: {
          values: Array.from({ length: 6 }, (_, i) => ({
            k: String(i + 1),
            v: i + 1,
          })),
        },
        encoding: {
          color: { field: "k", type: "nominal" },
          radius: { field: "k", type: "nominal" },
          theta: { value: Math.PI * 2 },
        },
        mark: "arc",
      });

      const zeroAnglePie = JSON.stringify({
        data: {
          values: [
            { k: "1", v: 1 },
            { k: "2", v: 2 },
            { k: "3", v: 3 },
            { k: "4", v: 4 },
            { k: "5", v: 5 },
            { k: "6", v: 0 },
          ],
        },
        encoding: {
          color: { field: "k", type: "nominal" },
          theta: { field: "v", type: "quantitative" },
        },
        mark: "arc",
      });

      const inertMeta = JSON.stringify({
        data: {
          values: [
            {
              encoding: { color: { scale: { scheme: "rainbow" } } },
              k: "A",
              v: 10,
            },
          ],
        },
        encoding: {
          x: { field: "k", type: "nominal" },
          y: { field: "v", type: "quantitative" },
        },
        mark: "bar",
        usermeta: {
          spec: {
            encoding: {
              color: {
                scale: { range: ["#112233", "#112233"], scheme: "turbo" },
                type: "nominal",
              },
            },
            layer: [
              { encoding: { y: { field: "a" } }, mark: "line" },
              { encoding: { y: { field: "b" } }, mark: "line" },
            ],
            resolve: { scale: { y: "independent" } },
          },
        },
      });

      const strokePalette = JSON.stringify({
        data: { values: rows },
        encoding: {
          stroke: {
            field: "k",
            scale: { range: ["#112233", "#112233"] },
            type: "nominal",
          },
          x: { field: "k", type: "nominal" },
          y: { field: "v", type: "quantitative" },
        },
        mark: "point",
      });

      const nestedDual: TopLevelSpec = {
        vconcat: [
          {
            data: { values: rows },
            encoding: {
              x: { field: "k", type: "nominal" },
              y: { field: "v", type: "quantitative" },
            },
            mark: "bar",
          },
          {
            data: { values: rows },
            layer: [
              {
                encoding: {
                  x: { field: "t", type: "temporal" },
                  y: { field: "v", type: "quantitative" },
                },
                mark: "line",
              },
              {
                encoding: {
                  x: { field: "t", type: "temporal" },
                  y: { field: "w", type: "quantitative" },
                },
                mark: "line",
              },
            ],
            resolve: { scale: { y: "independent" } },
          },
        ],
      };

      const compiledNestedDual = JSON.stringify(compile(nestedDual).spec);

      const composed = JSON.stringify(
        {
          hconcat: [
            {
              data: { values: rows },
              encoding: {
                x: { field: "k", type: "nominal" },
                y: { field: "v", type: "quantitative" },
              },
              mark: "bar",
            },
            {
              data: { values: rows },
              encoding: {
                x: { field: "k", type: "nominal" },
                y: {
                  field: "v",
                  scale: { domain: [34, 42] },
                  type: "quantitative",
                },
              },
              mark: "bar",
            },
          ],
        },
        null,
        2
      );

      const opacityMap = JSON.stringify({
        data: { values: polygons },
        encoding: {
          opacity: { field: "properties.total", type: "quantitative" },
        },
        mark: "geoshape",
        projection: { type: "mercator" },
      });

      const featureCollectionPoints = JSON.stringify({
        data: {
          values: [
            {
              features: [
                {
                  geometry: { coordinates: [0, 0], type: "Point" },
                  type: "Feature",
                },
              ],
              total: 50,
              type: "FeatureCollection",
            },
          ],
        },
        encoding: { color: { field: "total", type: "quantitative" } },
        mark: "geoshape",
        projection: { type: "mercator" },
      });

      const facetLayer = JSON.stringify({
        data: { values: rows },
        facet: { column: { field: "k", type: "nominal" } },
        spec: {
          layer: [
            { encoding: { x: { field: "k", type: "nominal" } }, mark: "rule" },
            {
              encoding: {
                x: { field: "k", type: "nominal" },
                y: {
                  field: "v",
                  scale: { domain: [34, 42] },
                  type: "quantitative",
                },
              },
              mark: "bar",
            },
          ],
        },
      });

      const namedHconcat = JSON.stringify({
        hconcat: [
          {
            data: { values: rows },
            encoding: {
              x: { field: "k", type: "nominal" },
              y: { field: "v", type: "quantitative" },
            },
            mark: "bar",
            name: "left_panel",
          },
          {
            data: { values: rows },
            encoding: {
              x: { field: "k", type: "nominal" },
              y: {
                field: "v",
                scale: { domain: [34, 42] },
                type: "quantitative",
              },
            },
            mark: "bar",
            name: "concat_0",
          },
        ],
      });

      const results = yield* Effect.all([
        lintVegaLiteSpec(pointMap, "points.vl.json"),
        lintVegaLiteSpec(dualOneY, "one-y.vl.json"),
        lintVegaLiteSpec(radialRings, "rings.vl.json"),
        lintVegaLiteSpec(zeroAnglePie, "zero-pie.vl.json"),
        lintVegaLiteSpec(inertMeta, "inert.vl.json"),
        lintVegaLiteSpec(strokePalette, "stroke.vl.json"),
        lintVegaSpec(compiledNestedDual, "nested-dual.vg.json"),
        lintVegaLiteSpec(composed, "composed.vl.json"),
        lintVegaLiteSpec(opacityMap, "opacity-map.vl.json"),
        lintVegaLiteSpec(featureCollectionPoints, "fc-points.vl.json"),
        lintVegaLiteSpec(facetLayer, "facet-layer.vl.json"),
        lintVegaLiteSpec(namedHconcat, "named-hconcat.vl.json"),
      ]);

      expect(results[0]).toEqual([]);
      expect(results[1]).toEqual([]);
      expect(results[2]).toEqual([]);
      expect(results[3]).toEqual([]);
      expect(results[4]).toEqual([]);
      expect(results[5]).toMatchObject([
        {
          location: { path: "encoding.stroke" },
          ruleId: "color/palette-cvd-distinguishable",
        },
      ]);
      expect(results[6]).toMatchObject([
        {
          location: { path: "marks.1.axes" },
          ruleId: "chart/no-dual-y-axis",
        },
      ]);
      expect(results[7]).toMatchObject([
        {
          location: { path: "hconcat.1.encoding.y.scale" },
          ruleId: "chart/bar-zero-baseline",
        },
      ]);
      expect(results[7]?.[0]?.location.line).toBeGreaterThan(1);
      expect(results[8]).toMatchObject([
        {
          location: { path: "projection.type" },
          ruleId: "map/no-mercator-choropleth",
        },
        {
          location: { path: "encoding.opacity.field" },
          ruleId: "map/choropleth-normalized",
        },
      ]);
      expect(results[9]).toEqual([]);
      expect(results[10]).toMatchObject([
        {
          location: { path: "spec.layer.1.encoding.y.scale" },
          ruleId: "chart/bar-zero-baseline",
        },
      ]);
      expect(results[11]).toMatchObject([
        {
          location: { path: "hconcat.1.encoding.y.scale" },
          ruleId: "chart/bar-zero-baseline",
        },
      ]);
    })
  );
});
