import { describe, expect } from "bun:test";

import { effectTest } from "@xvx/core/testing";
import { Effect } from "effect";
import type { Schema } from "effect";

import { lintVegaSpec } from "./index.ts";

const ruleId = "chart/no-pie-high-cardinality";
const failed = { ruleId, outcome: "failed" };
const unknown = { ruleId, outcome: "cantTell" };

const raw = (spec: Schema.JsonObject) =>
  lintVegaSpec(JSON.stringify(spec), "pie-splits.vg.json");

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
const facetByG = { data: "t", name: "f", groupby: "g" };

const facetArc = {
  type: "group",
  from: { facet: facetByG },
  marks: [{ ...arc, from: { data: "f" } }],
};

describe("pie panel angular partitioning and shadowing", () => {
  effectTest(
    "reports partially blocked parent groups alongside inline pies",
    Effect.gen(function* partialParentTest() {
      const results = yield* raw({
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

      expect(results.filter((d) => d.ruleId === ruleId)).toMatchObject([
        unknown,
      ]);
    })
  );

  effectTest(
    "detects explicit-angle, stacked, and filtered split pies",
    Effect.gen(function* splitVariants() {
      const explicitAngles = yield* raw({
        data: [
          {
            name: "t",
            values: Array.from({ length: 8 }, (_, c) => ({
              g: c,
              startAngle: (c * Math.PI) / 4,
              endAngle: ((c + 1) * Math.PI) / 4,
            })),
          },
        ],
        marks: [facetArc],
      });

      expect(explicitAngles).toMatchObject([unknown]);

      const stackedSplit = yield* raw({
        data: [
          {
            name: "t",
            values: Array.from({ length: 8 }, (_, c) => ({
              c,
              g: c % 2,
              v: 1,
            })),
            transform: [
              {
                type: "stack",
                field: "v",
                offset: "normalize",
                as: ["a0", "a1"],
              },
            ],
          },
        ],
        marks: [
          {
            type: "group",
            from: { facet: facetByG },
            marks: [
              {
                type: "arc",
                from: { data: "f" },
                encode: {
                  enter: {
                    startAngle: { signal: "datum.a0 * 2 * PI" },
                    endAngle: { signal: "datum.a1 * 2 * PI" },
                  },
                },
              },
            ],
          },
        ],
      });

      expect(stackedSplit).toMatchObject([unknown]);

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
    })
  );

  effectTest(
    "detects extreme uneven split pies in both weight orders and 6+2 splits",
    Effect.gen(function* unevenSplits() {
      for (const [splitAt, a, b] of [
        [4, 5000, 1],
        [4, 1, 10_000_000_000],
        [4, 10_000_000_000, 1],
        [4, 10_000_000_001, 1],
        [4, 1e15, 1],
        [6, 2000, 1],
        [6, 6e14, 1],
      ] as const) {
        const results = yield* raw({
          data: [
            {
              name: "t",
              values: Array.from({ length: 8 }, (_, c) => ({
                c,
                g: c < splitAt ? "a" : "b",
                v: c < splitAt ? a : b,
              })),
              transform: [{ type: "pie", field: "v" }],
            },
          ],
          marks: [facetArc],
        });

        expect(results).toMatchObject([unknown]);
      }
    })
  );

  effectTest(
    "counts nested independent pies and reversed half-donuts accurately",
    Effect.gen(function* independentPanels() {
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

      const reversedHalfDonuts = yield* raw({
        data: [
          {
            name: "t",
            values: [
              ...Array.from({ length: 6 }, (_, c) => ({ g: "a", c, v: 1 })),
              { g: "b", c: 0, v: 1 },
              { g: "b", c: 1, v: 1 },
            ],
          },
        ],
        marks: [
          {
            type: "group",
            from: { facet: facetByG },
            data: [
              {
                name: "local",
                source: "f",
                transform: [
                  { type: "pie", field: "v", startAngle: Math.PI, endAngle: 0 },
                ],
              },
            ],
            marks: [{ ...arc, from: { data: "local" } }],
          },
        ],
      });

      expect(reversedHalfDonuts).toMatchObject([failed]);
      expect(reversedHalfDonuts[0]?.message).toContain(
        "1 of 2 panels (maximum 6 slices)"
      );

      const narrowOverlap = yield* raw({
        data: [
          {
            name: "t",
            values: [
              ...Array.from({ length: 6 }, (_, i) => ({
                g: "a",
                startAngle: 1 + (i * 1e-9) / 6,
                endAngle: 1 + ((i + 1) * 1e-9) / 6,
              })),
              { g: "b", startAngle: 1 + 0.95e-9, endAngle: 1 + 1.45e-9 },
              { g: "b", startAngle: 1 + 1.45e-9, endAngle: 1 + 1.95e-9 },
            ],
          },
        ],
        marks: [facetArc],
      });

      expect(narrowOverlap).toMatchObject([failed]);
      expect(narrowOverlap[0]?.message).toContain(
        "1 of 2 panels (maximum 6 slices)"
      );
    })
  );

  effectTest(
    "preserves confirmed full-pie warnings alongside overlapping or disjoint semicircles",
    Effect.gen(function* mixedPanels() {
      const fullSix = Array.from({ length: 6 }, (_, i) => ({
        g: "full",
        startAngle: (i * Math.PI) / 3,
        endAngle: ((i + 1) * Math.PI) / 3,
      }));

      const overlapping = yield* raw({
        data: [
          {
            name: "t",
            values: [
              ...fullSix,
              { g: "s1", startAngle: -Math.PI / 2, endAngle: 0 },
              { g: "s1", startAngle: 0, endAngle: Math.PI / 2 },
              { g: "s2", startAngle: 0, endAngle: Math.PI / 2 },
              { g: "s2", startAngle: Math.PI / 2, endAngle: Math.PI },
            ],
          },
        ],
        marks: [facetArc],
      });

      expect(overlapping).toMatchObject([failed]);
      expect(overlapping[0]?.message).toContain(
        "1 of 3 panels (maximum 6 slices)"
      );

      const disjoint = yield* raw({
        data: [
          {
            name: "t",
            values: [
              ...fullSix,
              { g: "s1", startAngle: -Math.PI, endAngle: -Math.PI / 2 },
              { g: "s1", startAngle: -Math.PI / 2, endAngle: 0 },
              { g: "s2", startAngle: 0, endAngle: Math.PI / 2 },
              { g: "s2", startAngle: Math.PI / 2, endAngle: Math.PI },
            ],
          },
        ],
        marks: [facetArc],
      });

      expect(disjoint).toMatchObject([unknown, failed]);
    })
  );

  effectTest(
    "preserves blocked lineage for a shadowed lookup dataset",
    Effect.gen(function* shadowedLookup() {
      const results = yield* raw({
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
        results.filter((d) => d.ruleId === "chart/bar-zero-baseline")
      ).toMatchObject([
        { ruleId: "chart/bar-zero-baseline", outcome: "cantTell" },
      ]);
    })
  );
});
