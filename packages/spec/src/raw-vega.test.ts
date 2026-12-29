import { describe, expect } from "bun:test";

import { effectTest } from "@xvx/core/testing";
import type { Schema } from "effect";
import { Effect } from "effect";

import { lintVegaSpec } from "./index.ts";

const uri = "chart.vg.json";
const v5 = "https://vega.github.io/schema/vega/v5.json";
const v6 = "https://vega.github.io/schema/vega/v6.json";

const data = [
  {
    name: "table",
    values: [
      { category: "A", value: 35, end: 40 },
      { category: "B", value: 38, end: 42 },
    ],
  },
];

const from = { data: "table" };
const measure = { field: "value", scale: "size" };
const baseline = { scale: "size", value: 0 };

const scale = {
  name: "size",
  type: "linear",
  domain: [34, 42],
  range: "height",
  zero: false,
};

const truncated = {
  $schema: v5,
  data,
  marks: [
    { type: "rect", from, encode: { enter: { y: measure, y2: baseline } } },
  ],
  scales: [scale],
};

const inspect = (spec: Schema.JsonObject) =>
  lintVegaSpec(JSON.stringify(spec, null, 2), uri);

const bar = "chart/bar-zero-baseline";
const pie = "chart/no-pie-high-cardinality";

const arc = {
  type: "arc",
  from,
  encode: {
    enter: {
      startAngle: { field: "startAngle" },
      endAngle: { field: "endAngle" },
    },
  },
};

const slices = Array.from({ length: 6 }, (_, index) => ({ value: index + 1 }));

const pieData = {
  name: "table",
  values: slices,
  transform: [{ type: "pie", field: "value" }],
};

describe("offline Vega", () => {
  effectTest(
    "checks v5 enter, v6 split encodings, reversed horizontal endpoints and schema-less stacks",
    Effect.gen(function* bars() {
      const vertical = yield* inspect(truncated);
      expect(vertical).toMatchObject([{ ruleId: bar, outcome: "failed" }]);

      const split = yield* inspect({
        ...truncated,
        $schema: v6,
        marks: [
          {
            type: "rect",
            from,
            style: "bar",
            encode: { enter: { x: baseline }, update: { x2: measure } },
          },
        ],
      });

      expect(split[0]?.message).toContain("x-axis");

      const stacked = yield* inspect({
        data: [
          ...data,
          {
            name: "stacked",
            source: "table",
            transform: [{ type: "stack", field: "value", as: ["low", "high"] }],
          },
        ],
        marks: [
          {
            type: "rect",
            from: { data: "stacked" },
            encode: {
              update: {
                y: { ...measure, field: "low" },
                y2: { ...measure, field: "high" },
              },
            },
          },
        ],
        scales: [scale],
      });

      expect(stacked).toMatchObject([{ ruleId: bar, outcome: "failed" }]);

      const clean = yield* inspect({
        ...truncated,
        $schema: v6.replace("v6", "v6.4.4"),
        scales: [{ ...scale, domain: [0, 42] }],
        marks: [
          ...truncated.marks,
          {
            type: "rect",
            from,
            encode: { update: { x: measure, x2: baseline } },
          },
        ],
      });

      expect(clean).toEqual([]);
    })
  );

  effectTest(
    "excludes heatmaps, brushes, intervals, histograms, log scales and overwritten enter channels",
    Effect.gen(function* adversarial() {
      const rect = { type: "rect", from, style: "bar" };
      const tile = { field: "category", scale: "band" };

      const results = yield* inspect({
        $schema: v5.replace("v5", "v5.33.0"),
        data: [
          ...data,
          {
            name: "hist",
            source: "table",
            transform: [
              {
                type: "bin",
                field: "value",
                extent: [30, 50],
                as: ["lo", "hi"],
              },
            ],
          },
        ],
        scales: [
          scale,
          { ...scale, name: "count", domain: [0, 42] },
          { ...scale, type: "log", name: "log" },
          { name: "band", type: "band", range: "width", domain: ["A", "B"] },
        ],
        marks: [
          { ...rect, encode: { enter: { x: tile, y: tile, fill: measure } } },
          {
            ...rect,
            encode: {
              update: {
                x: { signal: "width/2" },
                x2: { signal: "width" },
                fillOpacity: { signal: "0.3" },
              },
            },
          },
          {
            ...rect,
            encode: { update: { x: measure, x2: { signal: "width/2" } } },
          },
          {
            ...rect,
            encode: {
              enter: { y: measure, y2: baseline },
              update: { y2: { field: "end", scale: "size" } },
            },
          },
          {
            ...rect,
            encode: {
              enter: { x: measure, x2: { field: "end", scale: "size" } },
            },
          },
          {
            ...rect,
            encode: {
              enter: { x: { ...measure, scale: "log" }, x2: { value: 0 } },
            },
          },
          {
            ...rect,
            from: { data: "hist" },
            encode: {
              enter: {
                x: { ...measure, field: "lo" },
                x2: { ...measure, field: "hi" },
                y: { field: "value", scale: "count" },
                y2: { scale: "count", value: 0 },
              },
            },
          },
        ],
      });

      expect(results).toEqual([]);
    })
  );

  effectTest(
    "counts transformed and angular slices, skipping unrelated arcs",
    Effect.gen(function* pies() {
      const many = yield* inspect({
        $schema: v6,
        data: [pieData],
        marks: [arc],
      });

      expect(many).toMatchObject([{ ruleId: pie, outcome: "failed" }]);

      const filtered = yield* inspect({
        $schema: v5,
        data: [
          {
            ...pieData,
            transform: [
              { type: "filter", expr: "datum.value > 1" },
              ...pieData.transform,
            ],
          },
        ],
        marks: [arc],
      });

      expect(filtered).toEqual([]);

      const angles = yield* inspect({
        data: [{ name: "table", values: slices }],
        marks: [
          { type: "arc", from },
          { ...arc, encode: { update: { endAngle: { field: "value" } } } },
        ],
      });

      expect(angles).toMatchObject([{ ruleId: pie, outcome: "failed" }]);
    })
  );

  effectTest(
    "reports blocked data for pies, bars and specs without a countable mark",
    Effect.gen(function* external() {
      const url = "https://example.invalid/data.json";

      const remote = yield* inspect({
        ...truncated,
        data: [{ name: "table", url }],
      });

      expect(remote).toMatchObject([{ ruleId: bar, outcome: "cantTell" }]);

      const local = yield* inspect({
        data: [
          {
            name: "table",
            url: new URL("../package.json", import.meta.url).href,
          },
        ],
        marks: [arc],
      });

      expect(local).toMatchObject([{ ruleId: pie, outcome: "cantTell" }]);
      const other = yield* inspect({ data: [{ name: "table", url }] });
      expect(other).toMatchObject([
        { ruleId: "spec/incomplete-evaluation", outcome: "cantTell" },
      ]);
    })
  );

  effectTest(
    "checks root and nested palettes at their original locations, skipping ramps and inline data",
    Effect.gen(function* palettes() {
      const unsafe = {
        name: "colors",
        type: "ordinal",
        range: ["#cc3311", "#228833"],
      };

      const rainbow = {
        name: "rain",
        type: "linear",
        range: { scheme: "rainbow" },
      };

      const results = yield* inspect({
        $schema: v6,
        scales: [rainbow],
        marks: [
          {
            type: "group",
            scales: [
              unsafe,
              {
                ...rainbow,
                name: "other",
                range: { scheme: "turbo" },
              },
            ],
          },
        ],
      });

      expect(results.map((d) => d.location.path)).toEqual([
        "scales.0.range.scheme",
        "marks.0.scales.0",
        "marks.0.scales.1.range.scheme",
      ]);
      expect(results[1]?.ruleId).toBe("color/palette-cvd-distinguishable");
      expect(results[2]?.location.line).toBeGreaterThan(1);
      expect(results[2]?.ruleId).toBe("color/no-rainbow-palette");

      const invalid = yield* Effect.flip(
        inspect({
          scales: [{ ...rainbow, range: { scheme: { name: "turbo" } } }],
        })
      );

      expect(invalid).toMatchObject({
        stage: "spectral",
        cause: "Invalid Vega specification",
      });

      const safe = yield* inspect({
        data: [{ name: "table", values: [{ scales: [rainbow, unsafe] }] }],
        scales: [
          { ...unsafe, type: "linear" },
          {
            ...unsafe,
            name: "okabe",
            range: ["#0072b2", "#e69f00", "#009e73"],
          },
          { ...rainbow, range: { scheme: "viridis" } },
        ],
      });

      expect(safe).toEqual([]);
    })
  );

  effectTest(
    "distinguishes Mercator area encodings from equal-area maps and stroke-only maps",
    Effect.gen(function* maps() {
      const features = [
        {
          name: "table",
          values: [
            {
              type: "Feature",
              geometry: {
                type: "Polygon",
                coordinates: [
                  [
                    [0, 0],
                    [1, 0],
                    [1, 1],
                    [0, 0],
                  ],
                ],
              },
              properties: { value: 1 },
            },
          ],
        },
      ];

      const region = {
        type: "shape",
        from,
        transform: [{ type: "geoshape", projection: "map" }],
      };

      const fill = { field: "properties.value", scale: "color" };

      const base = {
        data: features,
        projections: [{ name: "map", type: "mercator" }],
        scales: [
          {
            name: "color",
            type: "linear",
            range: ["red", "blue"],
            domain: [0, 1],
          },
        ],
        marks: [{ ...region, encode: { enter: { fill } } }],
      };

      const bad = yield* inspect({ ...base, $schema: v5 });
      expect(bad).toMatchObject([
        { ruleId: "map/no-mercator-choropleth", outcome: "failed" },
        { ruleId: "map/choropleth-normalized", outcome: "cantTell" },
      ]);

      const equal = yield* inspect({
        ...base,
        $schema: v6,
        projections: [{ name: "map", type: "equalEarth" }],
      });

      expect(equal).toMatchObject([
        { ruleId: "map/choropleth-normalized", outcome: "cantTell" },
      ]);

      const stroke = yield* inspect({
        ...base,
        marks: [
          {
            ...region,
            encode: { update: { stroke: fill, fill: { value: null } } },
          },
        ],
      });

      expect(stroke).toEqual([]);
    })
  );

  effectTest(
    "checks temporal orientation and ignores decorative, shared and hidden secondary axes",
    Effect.gen(function* axes() {
      const time = {
        name: "date",
        type: "utc",
        range: "width",
        domain: [0, 100],
      };

      const date = { field: "value", scale: "date" };

      const line = {
        type: "line",
        from,
        encode: { enter: { x: date, y: measure } },
      };

      const area = {
        type: "area",
        from,
        encode: { update: { x: measure, y: date } },
      };

      const base = { data, scales: [scale, time, { ...scale, name: "other" }] };
      const vertical = yield* inspect({ ...base, marks: [area, line] });
      expect(vertical).toMatchObject([
        { ruleId: "timeseries/temporal-axis-orientation" },
      ]);

      const marks = [
        line,
        { ...line, encode: { update: { y: { ...measure, scale: "other" } } } },
      ];

      const left = { orient: "left", scale: "size" };
      const right = { orient: "right", scale: "other" };
      const bad = yield* inspect({ ...base, marks, axes: [left, right] });
      expect(bad).toMatchObject([{ ruleId: "chart/no-dual-y-axis" }]);

      const clean = yield* inspect({
        ...base,
        marks,
        axes: [
          left,
          { ...right, grid: true, labels: false },
          { ...right, scale: "size" },
        ],
      });

      expect(clean).toEqual([]);

      const decorative = yield* inspect({
        ...base,
        marks: [line, line],
        axes: [left, right],
      });

      expect(decorative).toEqual([]);
    })
  );
});
