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
        values: Array.from({ length: 6 }, (_, x) => ({ x })),
      };

      const grouped = yield* inspect({
        scales: [scale],
        data: [table],
        marks: [
          {
            type: "group",
            scales: [{ ...scale, domain: [0, 1] }],
            data: [{ name: "t", values: [{ x: 1 }] }],
            marks: [
              {
                type: "rect",
                from: { data: "t" },
                encode: {
                  enter: { x: { field: "x", scale: "size" }, x2: { value: 0 } },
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

      expect(grouped).toMatchObject([
        { ruleId: "chart/bar-zero-baseline", outcome: "cantTell" },
        { ruleId: "chart/no-pie-high-cardinality", outcome: "cantTell" },
      ]);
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
