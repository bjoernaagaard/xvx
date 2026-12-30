import { describe, expect } from "bun:test";

import { effectTest } from "@xvx/core/testing";
import { Effect } from "effect";
import type { Schema } from "effect";

import { lintVegaSpec, lintVegaLiteSpec } from "./index.ts";

const raw = (spec: Schema.JsonObject) =>
  lintVegaSpec(JSON.stringify(spec), "example.vg.json");

const lite = (spec: Schema.JsonObject) =>
  lintVegaLiteSpec(JSON.stringify(spec), "example.vl.json");

const incomplete = {
  ruleId: "spec/incomplete-evaluation",
  outcome: "cantTell",
};

const rainbow = { ruleId: "color/no-rainbow-palette", outcome: "failed" };
const truncated = { ruleId: "chart/bar-zero-baseline", outcome: "failed" };

const values = [
  { v: 30, c: "a", r: "x" },
  { v: 50, c: "b", r: "y" },
];

const data = [{ name: "t", values }];
const from = { data: "t" };

const scale = {
  name: "q",
  range: "height",
  type: "linear",
  domain: [20, 60],
  zero: false,
};

const q = { scale: "q", field: "v" };
const zero = { scale: "q", value: 0 };

const rect = (enter: Schema.JsonObject) => ({
  type: "rect",
  from,
  encode: { enter },
});

const selection = {
  params: [{ name: "s", select: "point" }],
  mark: "bar",
  data: { values },
};

const palette = (scheme: string) => ({
  color: { field: "v", type: "quantitative", scale: { scheme } },
});

describe("offline applicability", () => {
  effectTest(
    "retains static and realized failures with interactive Vega-Lite selections and unsupported evaluation",
    Effect.gen(function* selectionRules() {
      const active = yield* lite({
        ...selection,
        encoding: {
          ...palette("rainbow"),
          x: { field: "c", type: "nominal" },
          y: { field: "v", type: "quantitative", scale: { domain: [20, 60] } },
        },
      });

      expect(active).toMatchObject([rainbow, truncated]);
      const jet = yield* lite({ ...selection, encoding: palette("jet") });
      expect(jet).toMatchObject([rainbow, incomplete]);

      const limited = yield* lite({
        mark: "point",
        data: { sequence: { start: 0, stop: 60_000 } },
        encoding: palette("turbo"),
      });

      expect(limited).toMatchObject([rainbow, incomplete]);
    })
  );
  effectTest(
    "runs bounded cross products, facets, pre-binned bars and signal-stepped histograms",
    Effect.gen(function* bounded() {
      const facet = yield* lite({
        mark: "point",
        data: { values },
        encoding: {
          column: { field: "c", type: "nominal" },
          row: { field: "r", type: "nominal" },
          x: { field: "v", type: "quantitative" },
        },
      });

      expect(facet).toEqual([]);

      const cross = yield* raw({
        data: [{ name: "t", values, transform: [{ type: "cross" }] }],
      });

      expect(cross).toEqual([]);

      const pre = yield* lite({
        mark: "bar",
        data: {
          values: [
            { v: 2, b: 5, y: 1 },
            { v: 5, b: 8, y: 4 },
          ],
        },
        encoding: {
          x: {
            field: "v",
            type: "quantitative",
            bin: "binned",
            scale: { bins: { step: 3 } },
          },
          x2: { field: "b" },
          y: { field: "y", type: "quantitative" },
        },
      });

      expect(pre).toEqual([]);

      const hist = yield* raw({
        signals: [{ name: "step", value: 5 }],
        data: [
          {
            name: "t",
            values,
            transform: [
              {
                type: "bin",
                extent: [20, 60],
                field: "v",
                step: { signal: "step" },
                signal: "bounds",
              },
            ],
          },
        ],
        scales: [{ ...scale, bins: { signal: "bounds" } }],
        marks: [
          rect({ y: { ...q, field: "bin0" }, y2: { ...q, field: "bin1" } }),
        ],
      });

      expect(hist).toEqual([]);
    })
  );

  effectTest(
    "preserves hover bars and excludes far-edge shading and signal brushes",
    Effect.gen(function* edges() {
      for (const range of ["height", [{ signal: "height" }, 0]]) {
        const chart = { data, scales: [{ ...scale, range }] };

        const good = yield* raw({
          ...chart,
          marks: [rect({ y: q, y2: { value: 0 } })],
        });

        expect(good).toEqual([]);

        const bottom = yield* raw({
          ...chart,
          marks: [
            rect({
              y: q,
              y2: { signal: "height" },
              fillOpacity: { signal: "0.9" },
            }),
          ],
        });

        expect(bottom).toMatchObject([truncated]);
      }

      const horizontal = { data, scales: [{ ...scale, range: "width" }] };

      const band = yield* raw({
        ...horizontal,
        marks: [
          rect({ x: q, x2: { signal: "width" } }),
          rect({ x: { signal: "width/2" }, x2: { signal: "width" } }),
        ],
      });

      expect(band).toEqual([]);

      const hover = yield* raw({
        ...horizontal,
        marks: [
          rect({ x: q, x2: { value: 0 }, fillOpacity: { signal: "0.9" } }),
        ],
      });

      expect(hover).toMatchObject([truncated]);
    })
  );

  effectTest(
    "abstains for nonzero scaled anchors and incomparable or dynamic origins",
    Effect.gen(function* anchors() {
      const size = { ...scale, domain: [34, 42] };
      const height = { signal: "height" };

      for (const [axis, y2] of [
        [size, { scale: "q", value: 34 }],
        [size, { scale: "q", value: 40 }],
        [{ ...size, range: [100, 0] }, height],
        [{ ...size, reverse: { signal: "false" } }, height],
        [size, { value: 100 }],
      ] as const) {
        const result = yield* raw({
          height: 100,
          data,
          scales: [axis],
          marks: [rect({ y: q, y2 })],
        });

        expect(result).toMatchObject([
          { ruleId: truncated.ruleId, outcome: "cantTell" },
        ]);
      }
    })
  );
  effectTest(
    "skips heatmap cells sized by band scale signals",
    Effect.gen(function* heatmap() {
      const result = yield* raw({
        data,
        scales: [
          { name: "b", type: "band", domain: ["a", "b"], range: "width" },
          { name: "y", type: "band", domain: ["x", "y"], range: "height" },
        ],
        marks: [
          rect({
            x: { field: "c", scale: "b" },
            y: { field: "r", scale: "y" },
            width: { signal: "bandwidth('b')" },
            height: { signal: "bandwidth('y')" },
          }),
        ],
      });

      expect(result).toEqual([]);
    })
  );
  effectTest(
    "abstains for conditional, expression-driven, length-driven and signal-stack rects",
    Effect.gen(function* unresolved() {
      const uncertain = { ruleId: truncated.ruleId, outcome: "cantTell" };

      for (const mark of [
        rect({ y: [{ test: "datum.v>0", ...q }, { value: 0 }], y2: zero }),
        rect({ y: { signal: "scale('q', datum.v)" }, y2: zero }),
        rect({ y: q, y2: { signal: "scale('q', datum.low)" } }),
        rect({ y: q, y2: { signal: "scale('q', 20)" } }),
        rect({ y: { signal: "scale('q', datum.v)" }, height: { value: 10 } }),
        rect({ y: q, height: { signal: "height - scale('q', datum.v)" } }),
      ]) {
        const res = yield* raw({
          height: 100,
          data: [
            { name: "t", values: values.map((row) => ({ ...row, low: 20 })) },
          ],
          scales: [scale],
          marks: [mark],
        });

        expect(res).toMatchObject([uncertain]);
      }

      const stack = yield* raw({
        signals: [{ name: "offset", value: "zero" }],
        scales: [scale],
        marks: [
          {
            type: "group",
            data: [
              {
                name: "t",
                values,
                transform: [
                  {
                    type: "stack",
                    field: "v",
                    offset: { signal: "offset" },
                    as: ["lo", "hi"],
                  },
                ],
              },
            ],
            marks: [
              rect({ y: { ...q, field: "lo" }, y2: { ...q, field: "hi" } }),
              rect({ y: q, y2: zero }),
            ],
          },
        ],
      });

      expect(stack).toMatchObject([uncertain, truncated]);
    })
  );

  effectTest(
    "keeps group descendants when projections are dynamic, and applies Mercator by default",
    Effect.gen(function* groups() {
      const map = {
        type: "shape",
        from,
        transform: [{ type: "geoshape", projection: "map" }],
        encode: { enter: { fill: { field: "color" } } },
      };

      const group = { type: "group", marks: [map, rect({ y: q, y2: zero })] };

      const base = {
        data: [
          {
            name: "t",
            values: [
              {
                color: "red",
                v: 30,
                type: "Feature",
                geometry: {
                  type: "Polygon",
                  coordinates: [
                    [
                      [0, 0],
                      [1, 1],
                      [1, 0],
                      [0, 0],
                    ],
                  ],
                },
              },
            ],
          },
        ],
        scales: [scale],
      };

      const defaulted = yield* raw({
        ...base,
        marks: [{ ...group, projections: [{ name: "map" }] }],
      });

      expect(defaulted).toMatchObject([
        truncated,
        { ruleId: "map/no-mercator-choropleth", outcome: "failed" },
      ]);

      const configured = yield* raw({
        ...base,
        config: { projection: { type: "equalEarth" } },
        marks: [
          { type: "group", projections: [{ name: "map" }], marks: [map] },
        ],
      });

      expect(configured).toEqual([]);

      const dynamic = yield* raw({
        ...base,
        signals: [{ name: "kind", value: "mercator" }],
        marks: [
          {
            ...group,
            projections: [{ name: "map", type: { signal: "kind" } }],
          },
        ],
      });

      expect(dynamic).toMatchObject([
        truncated,
        { ruleId: "map/no-mercator-choropleth", outcome: "cantTell" },
      ]);
    })
  );

  effectTest(
    "skips hierarchy arcs through derived datasets",
    Effect.gen(function* sunburst() {
      const tree = {
        name: "hierarchy",
        values: Array.from({ length: 7 }, (_, id) => ({
          id,
          parent: id === 0 ? null : 0,
        })),
        transform: [
          { type: "stratify", key: "id", parentKey: "parent" },
          { type: "partition", size: [6.28, 100] },
        ],
      };

      const result = yield* raw({
        data: [
          tree,
          { name: "t", source: "hierarchy" },
          { name: "slices", values, transform: [{ type: "pie", field: "v" }] },
        ],
        marks: [
          {
            type: "arc",
            from,
            encode: {
              enter: { startAngle: { field: "x0" }, endAngle: { field: "x1" } },
            },
            zindex: 1,
          },
          {
            type: "arc",
            from: { data: "slices" },
            encode: {
              enter: {
                startAngle: { field: "startAngle" },
                endAngle: { field: "endAngle" },
              },
            },
          },
        ],
      });

      expect(result).toEqual([]);
    })
  );
  effectTest(
    "checks config ranges and reports unavailable canvas transforms without discarding warnings",
    Effect.gen(function* canvas() {
      const config = {
        range: {
          heatmap: { scheme: "turbo" },
          ramp: { scheme: "rainbow" },
        },
      };

      const ramp = yield* raw({
        config,
        scales: [
          { name: "color", type: "linear", domain: [20, 60], range: "ramp" },
        ],
      });

      expect(ramp).toMatchObject([rainbow, rainbow]);
      expect(ramp[0]?.location.path).toBe("config.range.heatmap.scheme");

      const invalid = yield* Effect.flip(
        raw({ config: { range: { heatmap: { scheme: { name: "turbo" } } } } })
      );

      expect(invalid).toMatchObject({
        stage: "spectral",
        cause: "Invalid Vega specification",
      });

      const first = yield* raw({
        config,
        data: [
          {
            name: "grid",
            values: [{ width: 2, height: 2, values: [0, 1, 1, 0] }],
            transform: [{ type: "heatmap" }],
          },
        ],
      });

      expect(first).toMatchObject([rainbow, rainbow, incomplete]);
      expect(first[2]?.message).toContain("canvas");

      const labels = yield* raw({
        data,
        marks: [
          { type: "symbol", name: "dots", from },
          {
            type: "text",
            from: { data: "dots" },
            encode: { enter: { text: { value: "A" } } },
            transform: [{ type: "label", size: [100, 100] }],
          },
        ],
      });

      expect(labels).toMatchObject([incomplete]);
      expect(labels[0]?.message).toContain("canvas");
    })
  );
});
