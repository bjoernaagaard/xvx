import { describe, expect } from "bun:test";

import { effectTest } from "@xvx/core/testing";
import { Effect } from "effect";
import { compile } from "vega-lite";
import type { TopLevelSpec } from "vega-lite";

import { lintVegaLiteSpec, lintVegaSpec } from "./index.ts";

const lite = (spec: TopLevelSpec) =>
  lintVegaLiteSpec(JSON.stringify(spec), "source.vl.json");

const both = (spec: TopLevelSpec) =>
  Effect.all([
    lite(spec),
    lintVegaSpec(JSON.stringify(compile(spec).spec), "compiled.vg.json"),
  ]);

const data = {
  values: Array.from({ length: 6 }, (_, i) => ({ k: String(i), v: i + 1 })),
};

const key = { field: "k", type: "nominal" } as const;
const value = { field: "v", type: "quantitative" } as const;
const truncated = { ruleId: "chart/bar-zero-baseline", outcome: "failed" };

const map = (type: string, coordinates: number[] | number[][] | number[][][]) =>
  both({
    data: {
      values: [
        {
          type: "Feature",
          geometry: { type, coordinates },
          properties: { v: 1 },
        },
      ],
    },
    mark: "geoshape",
    projection: { type: "mercator" },
    encoding: { opacity: { ...value, field: "properties.v" } },
  });

describe("realized marks and source locations", () => {
  effectTest(
    "checks the count axis, not the bin endpoints",
    Effect.gen(function* histograms() {
      const bin = { ...value, bin: true };

      for (const axis of ["x", "y"] as const) {
        for (const min of [0, 0.5]) {
          const count = {
            aggregate: "count" as const,
            type: "quantitative" as const,
            scale: { domain: [min, 2] },
          };

          const results = yield* both({
            data,
            mark: "bar",
            encoding:
              axis === "x" ? { x: count, y: bin } : { x: bin, y: count },
          });

          if (min === 0) {
            expect(results).toEqual([[], []]);
          } else {
            expect(results).toMatchObject([[truncated], [truncated]]);
            expect(results[0][0]?.location.path).toBe(`encoding.${axis}.scale`);
            expect(results[1][0]?.location).toEqual({
              uri: "compiled.vg.json",
            });
          }
        }
      }
    })
  );

  effectTest(
    "separates datum intervals from baseline bars and avoids guessed layer paths",
    Effect.gen(function* intervals() {
      const encoding = { x: key, y: { ...value, scale: { domain: [1, 6] } } };
      expect(
        yield* lite({
          data,
          mark: "bar",
          encoding: { ...encoding, y2: { datum: 2 } },
        })
      ).toEqual([]);
      const layered = yield* lite({ data, layer: [{ mark: "bar", encoding }] });
      expect(layered).toMatchObject([truncated]);
      expect(layered[0]?.location).toEqual({ uri: "source.vl.json" });
    })
  );

  effectTest(
    "requires two enabled axes and follows inherited scales in compiled groups",
    Effect.gen(function* axes() {
      const resolve = { scale: { y: "independent" } } as const;
      const line = { mark: "line", encoding: { x: key, y: value } } as const;
      const rule = { mark: "rule", encoding: { x: key } } as const;

      const hidden = {
        mark: "line",
        encoding: { y: { ...value, axis: null } },
      } as const;

      for (const layer of [
        [rule, rule],
        [line, rule],
        [line, hidden],
      ]) {
        expect(yield* lite({ data, resolve, layer })).toEqual([]);
      }

      const [source, raw] = yield* both({
        data,
        vconcat: [
          {
            layer: [
              line,
              {
                mark: "point",
                encoding: { x: key, y: { ...value, aggregate: "sum" } },
              },
            ],
            resolve,
          },
        ],
      });

      expect(source[0]?.location.path).toBe("vconcat.0.resolve.scale.y");
      expect(raw[0]?.location.path).toBe("marks.0.axes");
    })
  );

  effectTest(
    "counts only visible angular slices, not full rings",
    Effect.gen(function* slices() {
      const pie = {
        data,
        mark: "arc",
        encoding: { color: key, theta: value },
      } as const;

      const opacity = {
        condition: { test: "datum.v === 1", value: 0 },
        value: 1,
      };

      expect(
        yield* both({ ...pie, encoding: { ...pie.encoding, opacity } })
      ).toEqual([[], []]);
      expect(
        yield* both({
          ...pie,
          data: { values: data.values.map(({ k, v }) => ({ k, v: v - 1 })) },
        })
      ).toEqual([[], []]);
      expect(
        yield* both({
          ...pie,
          encoding: { color: key, radius: key, theta: { value: 2 * Math.PI } },
        })
      ).toEqual([[], []]);
    })
  );

  effectTest(
    "requires polygon geometry and does not invent a color path for opacity",
    Effect.gen(function* geography() {
      expect(yield* map("Point", [0, 0])).toEqual([[], []]);
      expect(
        yield* map("LineString", [
          [0, 0],
          [1, 1],
        ])
      ).toEqual([[], []]);

      const [source, raw] = yield* map("Polygon", [
        [
          [0, 0],
          [0, 1],
          [1, 1],
          [0, 0],
        ],
      ]);

      for (const findings of [source, raw]) {
        expect(findings).toMatchObject([
          { ruleId: "map/no-mercator-choropleth" },
          { ruleId: "map/choropleth-normalized" },
        ]);
        expect(findings[1]?.location.path).toBeUndefined();
      }

      expect(source[0]?.location.path).toBe("projection.type");
    })
  );
});
