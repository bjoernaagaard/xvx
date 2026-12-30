import { describe, expect, test } from "bun:test";

import { effectTest } from "@xvx/core/testing";
import type { Schema } from "effect";
import { Effect, Result } from "effect";

import {
  detectSpecKind,
  lintVegaSpec,
  lintVegaLiteSpec,
  SpecLintError,
} from "./index.ts";

const uri = "chart.vg.json";
const v5 = "https://vega.github.io/schema/vega/v5.json";
const v6 = "https://vega.github.io/schema/vega/v6.json";

const scale = {
  name: "size",
  type: "linear",
  domain: [34, 42],
  range: "height",
  zero: false,
};

const inspect = (spec: Schema.JsonObject) =>
  lintVegaSpec(JSON.stringify(spec, null, 2), uri);

describe("offline Vega", () => {
  test("dispatches supported schemas, leaving ambiguous input to file and MIME dispatch", () => {
    for (const $schema of [
      v5,
      v6,
      v5.replace("v5", "v5.33.0"),
      v6.replace("v6", "v6.4"),
    ]) {
      expect(detectSpecKind(JSON.stringify({ $schema }))).toBe("vega");
    }

    expect(
      detectSpecKind(
        JSON.stringify({ $schema: v5.replace("vega/", "vega-lite/") })
      )
    ).toBe("vega-lite");
    expect(detectSpecKind("{}")).toBeNull();
    expect(detectSpecKind("bad")).toBeNull();
  });
  effectTest(
    "preserves static warnings for unsupported schemes and avoids resolving shadowed group data from the root",
    Effect.gen(function* incomplete() {
      const palette = yield* inspect({
        scales: [{ ...scale, range: { scheme: "jet" } }],
      });

      expect(palette).toMatchObject([
        { ruleId: "color/no-rainbow-palette", outcome: "failed" },
        { outcome: "cantTell" },
      ]);

      const table = {
        name: "t",
        values: Array.from({ length: 7 }, (_, x) => ({ x })),
      };

      const grouped = (count: number) =>
        inspect({
          scales: [scale],
          axes: [{ scale: "size", orient: "left" }],
          data: [table],
          marks: [
            {
              type: "group",
              scales: [{ ...scale, range: "width", domain: [0, 1] }],
              axes: [{ scale: "size", orient: "bottom" }],
              data: [{ name: "t", values: table.values.slice(0, count) }],
              marks: [
                {
                  type: "rect",
                  from: { data: "t" },
                  encode: {
                    enter: {
                      x: { field: "x", scale: "size" },
                      x2: { value: 0 },
                    },
                  },
                },
                {
                  type: "arc",
                  from: { data: "t" },
                  encode: { enter: { endAngle: { field: "x" } } },
                },
              ],
            },
          ],
        });

      expect(yield* grouped(3)).toMatchObject([
        { ruleId: "chart/bar-zero-baseline", outcome: "cantTell" },
      ]);
      const many = yield* grouped(7);
      expect(many).toMatchObject([
        { ruleId: "chart/bar-zero-baseline", outcome: "cantTell" },
        { ruleId: "chart/no-pie-high-cardinality", outcome: "failed" },
      ]);
      expect(many[0]?.fix).toContain("each panel");
      expect(many[1]?.message).toContain("6 slices");
    })
  );

  effectTest(
    "evaluates a v6 dynamic domain, a group-height baseline and a filtered sequence offline",
    Effect.gen(function* bounded() {
      const spec = {
        $schema: v6,
        data: [
          {
            name: "series",
            transform: [
              { type: "sequence", start: 0, stop: 6 },
              { type: "formula", expr: "datum.data + 20", as: "value" },
              { type: "filter", expr: "datum.value > 20" },
            ],
          },
        ],
        scales: [{ ...scale, domain: { data: "series", field: "value" } }],
        marks: [
          {
            type: "rect",
            from: { data: "series" },
            encode: {
              enter: {
                y: { scale: "size", field: "value" },
                y2: { field: { group: "height" } },
              },
            },
          },
        ],
      };

      const results = yield* inspect(spec);
      expect(results).toMatchObject([
        { ruleId: "chart/bar-zero-baseline", outcome: "failed" },
      ]);
      expect(results[0]?.message).toContain("[21, 25]");
    })
  );

  effectTest(
    "redacts malformed input and schema failures and abstains on incompatible v5 features",
    Effect.gen(function* invalid() {
      const secret = "private-value";

      for (const source of [
        secret,
        JSON.stringify({ $schema: v6, marks: secret }),
        JSON.stringify({ $schema: v6.replace("v6", "v7") }),
      ]) {
        const result = yield* Effect.result(lintVegaSpec(source, uri));
        expect(Result.isFailure(result)).toBe(true);

        if (Result.isFailure(result)) {
          expect(result.failure).toBeInstanceOf(SpecLintError);
          expect(JSON.stringify(result.failure)).not.toContain(secret);
        }
      }

      const unsupported = yield* inspect({
        $schema: v5,
        data: [{ name: "x", transform: [{ type: "unsupported" }] }],
      });

      expect(unsupported).toMatchObject([{ outcome: "cantTell" }]);

      const unresolved = yield* inspect({
        $schema: v5,
        signals: [{ name: "s", update: "unknownV5Function()" }],
      });

      expect(unresolved).toMatchObject([{ outcome: "cantTell" }]);
    })
  );

  effectTest(
    "rejects global access and cycles and bounds expansion before evaluation",
    Effect.gen(function* limits() {
      const denied = yield* Effect.result(
        inspect({ signals: [{ name: "s", update: "globalThis.process" }] })
      );

      expect(Result.isFailure(denied)).toBe(true);

      const cycle = yield* Effect.result(
        inspect({
          signals: [
            { name: "a", update: "b" },
            { name: "b", update: "a" },
          ],
        })
      );

      expect(Result.isFailure(cycle)).toBe(true);

      for (const spec of [
        {
          data: [
            {
              name: "x",
              transform: [{ type: "sequence", start: 0, stop: 100_000 }],
            },
          ],
        },
        {
          marks: [
            {
              type: "group",
              data: [
                {
                  name: "x",
                  transform: [{ type: "graticule", precision: 0.01 }],
                },
              ],
            },
          ],
        },
        { signals: [{ name: "s", update: "sequence(100000)" }] },
        { signals: [{ name: "s", update: "range(100000)" }] },
        {
          data: [
            { name: "table", format: { type: "csv" }, values: "a,b\n1,2" },
          ],
        },
        {
          data: [
            {
              name: "table",
              values: [{ x: 1 }],
              transform: [
                { type: "bin", extent: [0, 1], maxbins: 100_000, field: "x" },
              ],
            },
          ],
        },
        {
          data: [
            {
              name: "x",
              values: [{}],
              transform: [
                { type: "formula", expr: "sequence(100000)", as: "out" },
              ],
            },
          ],
        },
        {
          marks: [
            {
              type: "rect",
              encode: { enter: { x: { signal: "length(sequence(100000))" } } },
            },
          ],
        },
        { scales: [{ ...scale, bins: { step: 0.00001 } }] },
        {
          scales: [
            {
              ...scale,
              domain: [60_000, 60_001],
              zero: true,
              bins: { step: 1 },
            },
          ],
        },
      ]) {
        const notices = yield* inspect(spec);
        expect(notices).toMatchObject([{ outcome: "cantTell" }]);
      }

      const lite = yield* lintVegaLiteSpec(
        JSON.stringify({
          mark: "point",
          data: { values: [{}] },
          transform: [{ calculate: "sequence(100000)", as: "out" }],
        }),
        "calc.vl.json"
      );

      expect(lite).toMatchObject([{ outcome: "cantTell" }]);
    })
  );
});

const lite = (spec: Schema.JsonObject) =>
  lintVegaLiteSpec(JSON.stringify(spec), "example.vl.json");

const incomplete = {
  ruleId: "spec/incomplete-evaluation",
  outcome: "cantTell",
};

const values = [
  { v: 30, c: "a", r: "x" },
  { v: 50, c: "b", r: "y" },
];

describe("offline limits", () => {
  effectTest(
    "denies signal and delimited formats in both grammars while permitting JSON",
    Effect.gen(function* formats() {
      const input = { values: "a,b\n1,2", format: { type: { signal: "f" } } };

      const vega = yield* inspect({
        signals: [{ name: "f", value: "csv" }],
        data: [{ ...input, name: "t" }],
      });

      expect(vega).toMatchObject([incomplete]);

      const vl = yield* lite({
        params: [{ name: "f", value: "csv" }],
        data: input,
        mark: "point",
      });

      expect(vl).toMatchObject([incomplete]);

      const group = yield* inspect({
        marks: [
          {
            type: "group",
            data: [
              { name: "t", values: input.values, format: { type: "tsv" } },
            ],
          },
        ],
      });

      expect(group).toMatchObject([incomplete]);

      const json = yield* inspect({
        signals: [{ name: "prop", value: "rows" }],
        data: [
          {
            name: "t",
            values: JSON.stringify({ rows: values }),
            format: { type: "json", property: { signal: "prop" } },
          },
        ],
      });

      expect(json).toEqual([]);
    })
  );

  effectTest(
    "limits cross products, encoded JSON rows, sampling and oversized tick counts",
    Effect.gen(function* limits() {
      const signals = [{ name: "n", value: 5 }];
      const axis = { scale: "size", orient: "left" };

      for (const spec of [
        {
          data: [
            {
              name: "t",
              transform: [
                { type: "sequence", start: 0, stop: 1500 },
                { type: "cross" },
              ],
            },
          ],
        },
        {
          signals: [{ name: "crossOn", value: true }],
          data: [
            {
              name: "t",
              values: Array.from({ length: 1500 }, (_, i) => ({ a: i, b: i })),
              transform: [
                {
                  type: "aggregate",
                  groupby: ["a", "b"],
                  cross: { signal: "crossOn" },
                },
              ],
            },
          ],
        },
        {
          data: [
            {
              name: "t",
              values: JSON.stringify(
                Array.from({ length: 60_000 }, () => ({}))
              ),
              format: { type: "json" },
            },
          ],
        },
        {
          data: [
            {
              name: "t",
              values,
              transform: [{ type: "kde", field: "v", steps: 60_000 }],
            },
          ],
        },
        {
          signals,
          data: [
            {
              name: "t",
              values,
              transform: [{ type: "kde", field: "v", steps: { signal: "n" } }],
            },
          ],
        },
        {
          data: [
            {
              name: "t",
              transform: [
                {
                  type: "density",
                  distribution: { function: "normal" },
                  extent: [0, 5],
                  steps: 60_000,
                },
              ],
            },
          ],
        },
        {
          signals: [{ name: "n", value: 60_000 }],
          scales: [scale],
          axes: [{ ...axis, tickCount: { signal: "n" } }],
        },
        { scales: [scale], axes: [{ ...axis, tickCount: 60_000 }] },
      ]) {
        const notices = yield* inspect(spec);
        expect(notices).toMatchObject([incomplete]);
      }
    })
  );
  effectTest(
    "redacts compiler values without losing known categories",
    Effect.gen(function* errors() {
      const secret = "PRIVATE_NOTEBOOK_TEXT";

      for (const [spec, reason] of [
        [
          { mark: "point", transform: [{ filter: { field: secret } }] },
          "Invalid field predicate",
        ],
        [
          { title: secret },
          "Invalid specification. Expected a mark or composition.",
        ],
        [
          {
            mark: "point",
            encoding: { x: { datum: { month: secret }, type: "temporal" } },
          },
          "Invalid month",
        ],
        [
          { mark: "point", transform: [{ as: "bad", calculate: "(" }] },
          "Unexpected end of input",
        ],
      ] as const) {
        const result = yield* Effect.result(lite(spec));
        expect(Result.isFailure(result)).toBe(true);

        if (Result.isFailure(result)) {
          expect(result.failure).toMatchObject({
            cause: reason,
            stage: "compile",
          });
          expect(JSON.stringify(result.failure)).not.toContain(secret);
        }
      }
    })
  );
});
