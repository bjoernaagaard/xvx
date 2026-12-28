import { describe, expect } from "bun:test";

import { effectTest } from "@xvx/core/testing";
import { Effect } from "effect";
import type { Schema } from "effect";

import { evaluateVegaSpec, lintVegaLiteSpec, lintVegaSpec } from "./index.ts";

const ruleId = "chart/no-pie-high-cardinality";
const failed = { ruleId, outcome: "failed" };
const unknown = { ruleId, outcome: "cantTell" };

const raw = (spec: Schema.JsonObject) =>
  lintVegaSpec(JSON.stringify(spec), "pies.vg.json");

const rows = Array.from({ length: 7 }, (_, c) => ({ c, v: 1 }));

const pie = {
  name: "t",
  values: rows,
  transform: [{ type: "pie", field: "v" }],
};

const arc = {
  type: "arc",
  from: { data: "t" },
  encode: {
    enter: {
      startAngle: { field: "startAngle" },
      endAngle: { field: "endAngle" },
    },
  },
};

const remote = { name: "t", url: "https://example.invalid/data.json" };
const facet = { data: "t", name: "f", groupby: "c" };
const nested = { type: "group", data: [pie], marks: [arc] };

const facetedPie = (
  values: readonly Schema.JsonObject[],
  fields?: Schema.JsonObject
) =>
  JSON.stringify({
    data: { values },
    facet: fields ?? { field: "g", type: "nominal" },
    spec: {
      mark: "arc",
      encoding: {
        color: { field: "c", type: "nominal" },
        theta: { field: "v", type: "quantitative" },
      },
    },
  });

describe("pie panels", () => {
  effectTest(
    "does not inherit a parent pie transform for fixed-angle local arcs",
    Effect.gen(function* decorative() {
      const fixed = {
        ...arc,
        encode: { enter: { startAngle: { value: 0 }, endAngle: { value: 1 } } },
      };

      const result = yield* raw({
        data: [pie],
        marks: [
          {
            type: "group",
            data: [{ name: "t", values: rows }],
            marks: [fixed],
          },
        ],
      });

      expect(result).toEqual([]);
    })
  );

  effectTest(
    "counts a local pie that shadows a parent hierarchy or blocked dataset",
    Effect.gen(function* shadowed() {
      const hierarchy = {
        name: "t",
        values: [
          { id: 0, parent: null },
          { id: 1, parent: 0 },
        ],
        transform: [
          { type: "stratify", key: "id", parentKey: "parent" },
          { type: "partition", size: [6.28, 100] },
        ],
      };

      for (const parent of [hierarchy, remote]) {
        const results = yield* raw({ data: [parent], marks: [nested] });

        expect(results.filter((d) => d.ruleId === ruleId)).toMatchObject([
          failed,
        ]);
      }
    })
  );

  effectTest(
    "reports blocked parent data for group and facet panels with inline pies",
    Effect.gen(function* blockedGroups() {
      for (const from of [{ data: "t" }, { facet }]) {
        const results = yield* raw({
          data: [remote],
          marks: [
            {
              type: "group",
              from,
              data: [{ ...pie, name: "local" }],
              marks: [{ ...arc, from: { data: "local" } }],
            },
          ],
        });

        expect(results).toMatchObject([unknown]);
        expect(results[0]?.message).toContain("external data URL");
      }
    })
  );

  effectTest(
    "does not pass a single precomputed pie split into eight one-slice facets",
    Effect.gen(function* split() {
      const results = yield* raw({
        data: [{ ...pie, values: [...rows, { c: 7, v: 1 }] }],
        marks: [
          {
            type: "group",
            from: { facet },
            marks: [{ ...arc, from: { data: "f" } }],
          },
        ],
      });

      expect(results).toMatchObject([unknown]);
    })
  );

  effectTest(
    "matches unnamed Vega scenes for empty mark names",
    Effect.gen(function* unnamed() {
      const results = yield* raw({
        data: [pie],
        marks: [{ ...arc, name: "" }],
      });

      expect(results).toMatchObject([failed]);
      expect(results[0]?.message).toBe(
        "Pie/donut arc chart renders 7 slices (XVX default maximum 5)."
      );
    })
  );

  effectTest(
    "ignores empty cells of a sparse two-dimensional facet grid",
    Effect.gen(function* sparse() {
      const source = facetedPie(
        [
          { row: "a", col: "x", c: 1, v: 1 },
          { row: "b", col: "y", c: 2, v: 1 },
        ],
        {
          row: { field: "row", type: "nominal" },
          column: { field: "col", type: "nominal" },
        }
      );

      expect(yield* lintVegaLiteSpec(source, "sparse.vl.json")).toEqual([]);
    })
  );

  effectTest(
    "reports the failing and total panel counts for each arc mark",
    Effect.gen(function* panels() {
      const mixed = facetedPie(
        Array.from({ length: 10 }, (_, c) => ({
          c,
          g: c < 7 ? "large" : "small",
          v: 10,
        }))
      );

      const { pieMarks } = yield* evaluateVegaSpec(mixed);
      expect(pieMarks).toMatchObject([
        { blocked: false, sliceCount: 7, panelCount: 2, failingPanelCount: 1 },
      ]);
      const results = yield* lintVegaLiteSpec(mixed, "mixed.vl.json");

      expect(results).toMatchObject([failed]);
      expect(results[0]?.message).toContain("1 of 2 panels (maximum 7 slices)");

      const many = facetedPie(
        Array.from({ length: 20 }, (_, g) =>
          rows.map((row) => ({ ...row, g }))
        ).flat()
      );

      const diagnostics = yield* lintVegaLiteSpec(many, "many.vl.json");

      expect(diagnostics).toMatchObject([failed]);
      expect(diagnostics[0]?.message).toContain(
        "20 of 20 panels (maximum 7 slices)"
      );
    })
  );

  effectTest(
    "preserves inherited blocked scale lineage when a child group shadows a dataset name",
    Effect.gen(function* shadowedScale() {
      const results = yield* raw({
        data: [remote, { name: "k", values: [{ v: 30 }, { v: 50 }] }],
        scales: [
          {
            name: "q",
            type: "linear",
            zero: false,
            domain: {
              fields: [
                { data: "t", field: "v" },
                { data: "k", field: "v" },
              ],
            },
            range: "height",
          },
        ],
        marks: [
          {
            type: "group",
            data: [{ name: "t", values: [{ v: 40 }] }],
            marks: [
              {
                type: "rect",
                from: { data: "t" },
                encode: {
                  enter: {
                    y: { scale: "q", field: "v" },
                    y2: { scale: "q", value: 0 },
                  },
                },
              },
            ],
          },
        ],
      });

      const baseline = results.filter(
        (d) => d.ruleId === "chart/bar-zero-baseline"
      );

      expect(baseline).toMatchObject([
        { ruleId: "chart/bar-zero-baseline", outcome: "cantTell" },
      ]);
    })
  );

  effectTest(
    "reports partially blocked parent groups, catches explicit/stack/filtered split pies, and counts nested independent pies",
    Effect.gen(function* partialAndSplitVariants() {
      const partialParent = yield* raw({
        data: [
          remote,
          { name: "ok", values: [{ g: "a" }] },
          { name: "combined", source: ["t", "ok"] },
        ],
        marks: [
          {
            type: "group",
            from: { data: "combined" },
            data: [
              {
                name: "local",
                values: [
                  { c: 0, v: 1 },
                  { c: 1, v: 1 },
                ],
                transform: [{ type: "pie", field: "v" }],
              },
            ],
            marks: [{ ...arc, from: { data: "local" } }],
          },
        ],
      });

      expect(partialParent.filter((d) => d.ruleId === ruleId)).toMatchObject([
        unknown,
      ]);

      const explicitAngles = yield* raw({
        data: [
          {
            name: "t",
            values: Array.from({ length: 8 }, (_, c) => ({
              c,
              startAngle: (c * Math.PI) / 4,
              endAngle: ((c + 1) * Math.PI) / 4,
            })),
          },
        ],
        marks: [
          {
            type: "group",
            from: { facet },
            marks: [{ ...arc, from: { data: "f" } }],
          },
        ],
      });

      expect(explicitAngles).toMatchObject([unknown]);

      const filteredGroups = yield* raw({
        data: [{ ...pie, values: [...rows, { c: 7, v: 1 }] }],
        marks: [
          {
            type: "group",
            from: { data: "t" },
            data: [
              {
                name: "one",
                source: "t",
                transform: [{ type: "filter", expr: "datum.c === parent.c" }],
              },
            ],
            marks: [{ ...arc, from: { data: "one" } }],
          },
        ],
      });

      expect(filteredGroups).toMatchObject([unknown]);

      const nestedIndependent = yield* raw({
        data: [{ name: "outer", values: [{ g: 0 }, { g: 1 }] }],
        marks: [
          {
            type: "group",
            from: { data: "outer" },
            data: [{ ...pie, name: "local" }],
            marks: [
              {
                type: "group",
                from: { facet: { data: "local", name: "f", groupby: "v" } },
                marks: [{ ...arc, from: { data: "f" } }],
              },
            ],
          },
        ],
      });

      expect(nestedIndependent).toMatchObject([failed]);
      expect(nestedIndependent[0]?.message).toContain(
        "2 of 2 panels (maximum 7 slices)"
      );
    })
  );

  effectTest(
    "preserves blocked lineage for shadowed lookup, catches uneven/6+2/stack splits, and keeps independent half-donuts clean",
    Effect.gen(function* lookupAndHalfDonut() {
      const shadowedLookup = yield* raw({
        data: [remote],
        scales: [
          {
            name: "y",
            type: "linear",
            zero: false,
            domain: [30, 50],
            range: "height",
          },
        ],
        marks: [
          {
            type: "group",
            data: [
              {
                name: "t",
                values: [{ k: 1, v: 40 }],
                transform: [
                  {
                    type: "lookup",
                    from: "t",
                    key: "k",
                    fields: ["k"],
                    as: ["details"],
                  },
                ],
              },
            ],
            marks: [
              {
                type: "rect",
                from: { data: "t" },
                encode: {
                  enter: {
                    y: { scale: "y", field: "v" },
                    y2: { scale: "y", value: 0 },
                  },
                },
              },
            ],
          },
        ],
      });

      expect(
        shadowedLookup.filter((d) => d.ruleId === "chart/bar-zero-baseline")
      ).toMatchObject([
        { ruleId: "chart/bar-zero-baseline", outcome: "cantTell" },
      ]);

      for (const pair of [
        [1, 0.001],
        [1, 10_000_000],
      ] as const) {
        const unevenSplit = yield* raw({
          data: [
            {
              name: "t",
              values: Array.from({ length: 8 }, (_, c) => ({
                c,
                g: c < 4 ? "a" : "b",
                v: c < 4 ? pair[0] : pair[1],
              })),
              transform: [{ type: "pie", field: "v" }],
            },
          ],
          marks: [
            {
              type: "group",
              from: { facet: { data: "t", name: "f", groupby: "g" } },
              marks: [{ ...arc, from: { data: "f" } }],
            },
          ],
        });

        expect(unevenSplit).toMatchObject([unknown]);
      }

      const splitSixTwo = yield* raw({
        data: [
          {
            name: "t",
            values: Array.from({ length: 8 }, (_, c) => ({
              c,
              g: c < 6 ? "a" : "b",
              v: 1,
            })),
            transform: [{ type: "pie", field: "v" }],
          },
        ],
        marks: [
          {
            type: "group",
            from: { facet: { data: "t", name: "f", groupby: "g" } },
            marks: [{ ...arc, from: { data: "f" } }],
          },
        ],
      });

      expect(splitSixTwo).toMatchObject([unknown]);

      const halfDonuts = yield* raw({
        data: [{ name: "outer", values: [{ g: 0 }, { g: 1 }] }],
        marks: [
          {
            type: "group",
            from: { data: "outer" },
            data: [
              {
                name: "local",
                values: [
                  { c: 0, v: 1 },
                  { c: 1, v: 2 },
                  { c: 2, v: 3 },
                ],
                transform: [{ type: "pie", field: "v", endAngle: Math.PI }],
              },
            ],
            marks: [{ ...arc, from: { data: "local" } }],
          },
        ],
      });

      expect(halfDonuts).toEqual([]);
    })
  );
});
