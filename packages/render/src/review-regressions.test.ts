import { afterAll, beforeAll, describe, expect } from "bun:test";

import { effectTest } from "@xvx/core/testing";
import { Effect, Layer } from "effect";
import { chromium } from "playwright";
import type { Browser } from "playwright";

import { ChromeBrowser } from "./browser.ts";
import { lintRenderedHtml } from "./lint-rendered.ts";

let browser: Browser;
let browserLayer: Layer.Layer<ChromeBrowser>;

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true });
  browserLayer = Layer.succeed(ChromeBrowser, ChromeBrowser.of({ browser }));
}, 30_000);

afterAll(async () => {
  await browser.close();
});

const lintHtml = (body: string, css = "") =>
  lintRenderedHtml(
    `<!doctype html><html lang="en"><head><title>Regression</title><style>body{margin:0;background:#ffffff;color:#111111;font:16px sans-serif}${css}</style></head><body><main>${body}</main></body></html>`,
    "regression.html"
  ).pipe(Effect.provide(browserLayer));

describe("render review regressions", () => {
  effectTest(
    "resolves sibling/nested SVG and stroked backgrounds, abstains on partial stripes, inspects tspan/use paint, scales font thresholds, and improves opacity/rounding messages",
    Effect.gen(function* checkContrastRegressions() {
      const diagnostics = yield* lintHtml(`
        <div style="position:relative;width:360px;height:120px">
          <svg width="360" height="120" role="img" aria-label="Paper" style="background:#162035;pointer-events:none"></svg>
          <svg style="position:absolute;left:0;top:0" width="360" height="120" role="img" aria-label="Title">
            <text id="split-ok" x="20" y="40" fill="#ffffff">Peak load</text>
            <text id="split-dark" x="20" y="90" fill="#111111">Peak dark</text>
          </svg>
        </div>
        <svg width="360" height="240" role="img" aria-label="Layered">
          <rect x="0" y="0" width="160" height="40" fill="#000000" />
          <svg width="160" height="40"><text id="nested-ok" x="10" y="25" fill="#ffffff">Nested</text></svg>
          <line x1="0" x2="180" y1="56" y2="56" stroke="#000000" stroke-width="32" />
          <text id="stroke-ok" x="10" y="65" fill="#ffffff">Stroked</text>
          <rect x="240" y="40" width="12" height="40" fill="#000000" />
          <text id="stripe-mixed" x="220" y="65" fill="#ffffff">HHHH</text>
          <text id="tspan-pale" x="10" y="110" fill="#111111"><tspan fill="#bbbbbb">Pending</tspan></text>
          <text id="tspan-dark" x="120" y="110" fill="#bbbbbb"><tspan fill="#111111">Clear</tspan></text>
          <defs>
            <text id="def-pale" x="220" y="110" fill="#bbbbbb">Reused</text>
            <text id="def-opacity" x="220" y="140" fill="#000000" opacity="0.25">FadedUse</text>
            <text id="def-scaled" x="440" y="420" font-size="24" fill="#888888" transform="scale(0.5)">ScaledUse</text>
          </defs>
          <use id="use-pale" href="#def-pale" />
          <use id="use-opacity" href="#def-opacity" />
          <use id="use-scaled" href="#def-scaled" />
          <text id="scaled-small" x="20" y="280" font-size="24" fill="#888888" transform="scale(0.5)">Small</text>
          <text id="scaled-large" x="100" y="85" font-size="12" fill="#888888" transform="scale(2)">Large</text>
          <text id="alpha-black" x="10" y="200" fill="#000000" fill-opacity="0.25">Faded</text>
          <text id="boundary-95" x="120" y="200" font-size="24" fill="#959595">Edge</text>
        </svg>
        <svg width="360" height="120" role="img" aria-label="Nested order">
          <svg width="360" height="120"><rect width="360" height="120" fill="#ffffff" /></svg>
          <rect width="360" height="120" fill="#000000" stroke="rgba(0,0,0,0)" stroke-width="40" />
          <text id="nested-order-ok" x="20" y="50" fill="#ffffff">Ordered</text>
        </svg>
        <svg width="160" height="140" role="img" aria-label="Vertical stripe">
          <rect x="0" y="55" width="160" height="14" fill="#000000" />
          <text id="v-stripe-mixed" transform="translate(60 110) rotate(-90)" fill="#ffffff">HHHHHH</text>
        </svg>`);

      const bySelector = (selector: string) =>
        diagnostics.filter(
          (item) =>
            item.ruleId === "perception/svg-text-contrast" &&
            item.location.selector === selector
        );

      expect(bySelector("#split-ok")).toEqual([]);
      expect(bySelector("#split-dark")).toMatchObject([{ outcome: "failed" }]);
      expect(bySelector("#nested-ok")).toEqual([]);
      expect(bySelector("#stroke-ok")).toEqual([]);
      expect(bySelector("#stripe-mixed")).toMatchObject([
        { outcome: "cantTell" },
      ]);
      expect(bySelector("#tspan-pale")).toMatchObject([{ outcome: "failed" }]);
      expect(bySelector("#tspan-dark")).toEqual([]);
      expect(bySelector("#use-pale")).toMatchObject([{ outcome: "failed" }]);
      expect(bySelector("#use-opacity")).toMatchObject([{ outcome: "failed" }]);
      expect(bySelector("#use-scaled")).toMatchObject([{ outcome: "failed" }]);
      expect(bySelector("#scaled-small")).toMatchObject([
        { outcome: "failed" },
      ]);
      expect(bySelector("#scaled-large")).toEqual([]);
      expect(bySelector("#alpha-black")[0]?.fix).toContain("opacity");
      expect(bySelector("#boundary-95")[0]?.message).toContain("2.995:1");
      expect(bySelector("#nested-order-ok")).toEqual([]);
      expect(bySelector("#v-stripe-mixed")).toMatchObject([
        { outcome: "cantTell" },
      ]);
    })
  );

  effectTest(
    "excludes clipped, off-canvas, zero-size, and occluded SVG text, preserves rotated overlap area, and flags 2-tick/centered vertical clusters",
    Effect.gen(function* checkGeometryRegressions() {
      const diagnostics = yield* lintHtml(`
        <svg width="360" height="160" role="img" aria-label="Visibility">
          <clipPath id="tiny"><rect width="4" height="4" /></clipPath>
          <g clip-path="url(#tiny)"><text id="clipped" x="30" y="40" fill="#bbbbbb">Clipped</text></g>
          <text id="outside" x="30" y="40" fill="#bbbbbb" transform="translate(0 200)">Outside</text>
          <text id="covered" x="30" y="90" fill="#bbbbbb">Covered</text>
          <rect x="20" y="65" width="120" height="40" fill="#ffffff" />
          <text id="wrap-a" x="200" y="30" fill="#111111"><tspan>West</tspan><tspan x="200" dy="60">East</tspan></text>
          <text id="wrap-mid" x="200" y="60" fill="#111111">North</text>
        </svg>
        <svg width="360" height="160" style="width:0;height:0" role="img" aria-label="Zero">
          <text id="zero-text" x="20" y="40" fill="#bbbbbb">Zero</text>
        </svg>
        <svg width="360" height="160" role="img" aria-label="Rotated">
          <text id="rot-5-a" transform="translate(60 30) rotate(5)" fill="#111111">Tuesday</text>
          <text id="rot-5-b" transform="translate(60 30) rotate(5) translate(0 22)" fill="#111111">Monday</text>
          <text id="rot-0-a" transform="translate(20 110)" fill="#111111">Tuesday</text>
          <text id="rot-0-b" transform="translate(20 110)" fill="#111111">Monday</text>
          <text id="rot-45-a" transform="translate(130 100) rotate(45)" fill="#111111">Tuesday</text>
          <text id="rot-45-b" transform="translate(130 100) rotate(45)" fill="#111111">Monday</text>
          <text id="vert-1" transform="translate(240 120) rotate(-90)" text-anchor="middle" fill="#111111">Zone 1</text>
          <text id="vert-2" transform="translate(285 120) rotate(-90)" text-anchor="middle" fill="#111111">Zone 2</text>
        </svg>
        <svg width="360" height="120" role="img" aria-label="Dual y titles">
          <text id="y-left" transform="translate(20 60) rotate(-90)" text-anchor="middle" fill="#111111">Power</text>
          <text id="y-right" transform="translate(340 60) rotate(90)" text-anchor="middle" fill="#111111">Price</text>
        </svg>`);

      const nonA11y = diagnostics.filter(
        (item) => !item.ruleId.startsWith("a11y/")
      );

      expect(
        nonA11y.filter((item) => item.ruleId === "perception/svg-text-contrast")
      ).toEqual([]);

      const overlaps = nonA11y.filter(
        (item) => item.ruleId === "layout/label-overlap"
      );

      expect(overlaps).toHaveLength(2);
      expect(overlaps[0]?.message).toContain("px²");
      expect(overlaps[0]?.message).toBe(overlaps[1]?.message);
      expect(
        nonA11y
          .filter((item) => item.ruleId === "layout/no-steep-rotated-labels")
          .map((item) => item.location.selector)
      ).toEqual(["#rot-45-a", "#rot-45-b", "#vert-1", "#vert-2"]);
    })
  );

  effectTest(
    "checks clipped HTML header text bounds and effective numeric table cell styles without hidden descendant leakage",
    Effect.gen(function* checkTableRegressions() {
      const diagnostics = yield* lintHtml(
        `
        <table id="tight" style="table-layout:fixed;width:160px">
          <tr><th style="white-space:nowrap;text-align:center">Operating revenue</th><th style="white-space:nowrap;text-align:center">Operating expenses</th></tr>
        </table>
        <table id="shifted" style="table-layout:fixed;width:540px">
          <tr><th style="white-space:nowrap;text-align:center">Operating revenue</th><th style="white-space:nowrap;text-align:center;transform:translateX(-30px)">Operating expenses</th></tr>
        </table>
        <table id="clipped-th" style="table-layout:fixed;width:160px">
          <tr><th style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Operating revenue</th><th style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Operating expenses</th></tr>
        </table>
        <table id="cells" style="width:300px">
          <tbody>
            <tr><td id="child-ok"><div style="text-align:right;font-variant-numeric:tabular-nums">1.00</div></td></tr>
            <tr><td id="override-bad" style="text-align:right;font-variant-numeric:tabular-nums"><div style="text-align:left;font-variant-numeric:normal">2.00</div></td></tr>
            <tr><td id="flex-bad" style="text-align:right;font-variant-numeric:tabular-nums"><div style="display:flex;justify-content:flex-start">3.00</div></td></tr>
            <tr><td id="flex-ok" style="font-variant-numeric:tabular-nums"><div style="display:flex;justify-content:flex-end">3.50</div></td></tr>
            <tr><td id="flex-col-ok" style="font-variant-numeric:tabular-nums"><div style="display:flex;flex-direction:column;align-items:flex-end">3.75</div></td></tr>
            <tr><td id="flex-auto-ok" style="font-variant-numeric:tabular-nums"><div style="display:flex"><div style="margin-left:auto"><span>3.90</span></div></div></td></tr>
            <tr><td id="rtl-ok" style="direction:rtl;text-align:start;font-variant-numeric:tabular-nums">4.00</td></tr>
            <tr><td id="hidden-suffix">5.00<span hidden>USD</span></td></tr>
            <tr><td id="hidden-digit">6.00<span hidden>9</span></td></tr>
          </tbody>
        </table>`
      );

      const overlaps = diagnostics.filter(
        (item) => item.ruleId === "layout/label-overlap"
      );

      expect(overlaps).toHaveLength(1);
      expect(overlaps[0]?.location.selector).toContain("#tight");

      const tableByCell = (selector: string) =>
        diagnostics.filter(
          (item) =>
            item.ruleId.startsWith("table/") &&
            item.location.selector === selector
        );

      expect(tableByCell("#child-ok")).toEqual([]);
      expect(tableByCell("#override-bad")).toHaveLength(2);
      expect(tableByCell("#flex-bad").map((d) => d.ruleId)).toEqual([
        "table/numeric-right-align",
      ]);
      expect(tableByCell("#flex-ok")).toEqual([]);
      expect(tableByCell("#flex-col-ok")).toEqual([]);
      expect(tableByCell("#flex-auto-ok")).toEqual([]);
      expect(tableByCell("#rtl-ok")).toEqual([]);
      expect(tableByCell("#hidden-suffix")).toHaveLength(2);
      expect(tableByCell("#hidden-digit")[0]?.message).toContain('"6.00"');
    })
  );
});
