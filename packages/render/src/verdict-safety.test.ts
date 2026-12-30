import { afterAll, beforeAll, describe, expect } from "bun:test";

import { effectTest } from "@xvx/core/testing";
import { Effect, Layer } from "effect";
import { chromium } from "playwright";
import type { Browser } from "playwright";

import { ChromeBrowser } from "./browser.ts";
import { lintRenderedHtml } from "./lint-rendered.ts";

let browser: Browser;
let layer: Layer.Layer<ChromeBrowser>;

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true });
  layer = Layer.succeed(ChromeBrowser, ChromeBrowser.of({ browser }));
}, 30_000);

afterAll(async () => {
  await browser.close();
});

const svgDoc = (
  body: string,
  attrs = 'role="img" aria-label="Chart"',
  css = ""
) =>
  `<!doctype html><html lang="en"><head><title>Fixture</title><style>body{margin:0;background:white;font:16px Arial}${css}</style></head><body><main><svg width="360" height="180" ${attrs}>${body}</svg></main></body></html>`;

const htmlDoc = (body: string, css = "") =>
  `<!doctype html><html lang="en"><head><title>Fixture</title><style>body{margin:0;color:black;background:white;font:20px sans-serif}table{border-spacing:0;width:320px}td,th{padding:0}${css}</style></head><body><main>${body}</main></body></html>`;

const cellsTable = (wrapCell: (value: string) => string) =>
  `<table><thead><tr><th>Revenue</th></tr></thead><tbody><tr><td id="n0">${wrapCell("1.00")}</td></tr><tr><td id="n1">${wrapCell("888.00")}</td></tr></tbody></table>`;

const lint = (html: string) =>
  lintRenderedHtml(html, "fixture.html").pipe(
    Effect.provide(layer),
    Effect.map((diagnostics) =>
      diagnostics.filter((item) => !item.ruleId.startsWith("a11y/"))
    )
  );

describe("SVG contrast surface, paint, scale, clipping, and occlusion (#5, #6, #7)", () => {
  effectTest(
    "resolves stroked backgrounds directly and abstains with cantTell across layered SVGs and partial backing",
    Effect.gen(function* checkSurfaces() {
      const strokeBg = yield* lint(
        svgDoc(
          `<line x2="200" y1="54" y2="54" stroke="black" stroke-width="40"/><text id="a" x="24" y="60" fill="white">HHHH</text>`
        )
      );

      expect(strokeBg).toEqual([]);

      const stripeFixed = yield* lint(
        svgDoc(
          `<rect width="180" height="100" fill="black"/><text id="a" x="24" y="60" fill="white">HHHH</text>`
        )
      );

      expect(stripeFixed).toEqual([]);

      const stripe = yield* lint(
        svgDoc(
          `<rect x="40" width="13" height="100" fill="black"/><text id="a" x="24" y="60" fill="white">HHHH</text>`
        )
      );

      expect(stripe).toMatchObject([
        { outcome: "cantTell", ruleId: "perception/svg-text-contrast" },
      ]);

      const split = yield* lint(
        svgDoc(
          `<rect width="360" height="180" fill="black"/></svg><svg style="position:absolute;left:0;top:0" width="360" height="180" role="img" aria-label="Overlay"><text id="a" x="24" y="60" fill="white">HHHH</text>`
        )
      );

      expect(split).toMatchObject([
        { outcome: "cantTell", ruleId: "perception/svg-text-contrast" },
      ]);

      const nested = yield* lint(
        svgDoc(
          `<rect width="360" height="180" fill="black"/><svg width="250" height="150" role="img" aria-label="Inner"><text id="a" x="24" y="60" fill="white">HHHH</text></svg>`
        )
      );

      expect(nested).toMatchObject([
        { outcome: "cantTell", ruleId: "perception/svg-text-contrast" },
      ]);
    })
  );

  effectTest(
    "reads tspan overrides, abstains on mixed tspans and <use> text, scales font size, advises opacity, and formats boundary ratios",
    Effect.gen(function* checkTextPaintAndMetrics() {
      const rich = yield* lint(
        svgDoc(
          `<text id="a" x="24" y="60" fill="#111"><tspan fill="#bbb">HHHH</tspan></text>`
        )
      );

      expect(rich).toMatchObject([
        { outcome: "failed", ruleId: "perception/svg-text-contrast" },
      ]);

      const inverse = yield* lint(
        svgDoc(
          `<text id="a" x="24" y="60" fill="#bbb"><tspan fill="#111">HHHH</tspan></text>`
        )
      );

      expect(inverse).toEqual([]);

      const mixed = yield* lint(
        svgDoc(
          `<text id="a" x="24" y="60"><tspan fill="#111">OK </tspan><tspan fill="#bbb">Pale</tspan></text>`
        )
      );

      expect(mixed).toMatchObject([
        { outcome: "cantTell", ruleId: "perception/svg-text-contrast" },
      ]);

      const useText = yield* lint(
        svgDoc(
          `<defs><text id="a" x="24" y="60" fill="#bbb">HHHH</text></defs><use href="#a"/>`
        )
      );

      expect(useText).toMatchObject([
        { outcome: "cantTell", ruleId: "perception/svg-text-contrast" },
      ]);

      const scaled = yield* lint(
        svgDoc(
          `<text id="a" x="24" y="60" fill="#888" font-size="24" transform="scale(.5)">HHHH</text>`
        )
      );

      expect(scaled).toMatchObject([
        { outcome: "failed", ruleId: "perception/svg-text-contrast" },
      ]);

      const magnified = yield* lint(
        svgDoc(
          `<text id="a" x="24" y="60" fill="#888" font-size="12" transform="scale(2)">HHHH</text>`
        )
      );

      expect(magnified).toEqual([]);

      const alpha = yield* lint(
        svgDoc(
          `<text id="a" x="24" y="60" fill="black" fill-opacity=".25">HHHH</text>`
        )
      );

      expect(alpha[0]?.fix).toContain("opacity");

      const alphaRgba = yield* lint(
        svgDoc(`<text id="a" x="24" y="60" fill="rgba(0,0,0,.25)">HHHH</text>`)
      );

      expect(alphaRgba[0]?.fix).toContain("opacity");

      const boundaryFail = yield* lint(
        svgDoc(
          `<text id="a" x="24" y="60" fill="#959595" font-size="24">HHHH</text>`
        )
      );

      expect(boundaryFail[0]?.outcome).toBe("failed");
      expect(boundaryFail[0]?.message).toContain("2.995:1");
      expect(boundaryFail[0]?.message).not.toContain("3.00:1");

      const boundaryPass = yield* lint(
        svgDoc(
          `<text id="a" x="24" y="60" fill="#949494" font-size="24">HHHH</text>`
        )
      );

      expect(boundaryPass).toEqual([]);
    })
  );

  effectTest(
    "excludes clipped, off-canvas, zero-size, and occluded SVG text while checking visible overflow",
    Effect.gen(function* checkVisibilityAndOcclusion() {
      const clipped = yield* lint(
        svgDoc(
          `<clipPath id="c"><rect width="8" height="8"/></clipPath><g clip-path="url(#c)"><text id="a" x="24" y="60" fill="#bbb">HHHH</text></g>`
        )
      );

      expect(clipped).toEqual([]);

      const clippedPair = yield* lint(
        svgDoc(
          `<text id="a" x="24" y="60" fill="black">HHHH</text><clipPath id="hide"><rect width="5" height="5"/></clipPath><text id="b" x="24" y="60" clip-path="url(#hide)">North</text>`
        )
      );

      expect(clippedPair).toEqual([]);

      const outside = yield* lint(
        svgDoc(
          `<text id="a" x="24" y="60" fill="#bbb" transform="translate(0 200)">HHHH</text>`
        )
      );

      expect(outside).toEqual([]);

      const moved = yield* lint(
        svgDoc(
          `<text id="a" x="24" y="60" fill="#bbb" transform="translate(0 200)">HHHH</text>`,
          'role="img" aria-label="Chart"',
          "svg{overflow:visible}"
        )
      );

      expect(moved).toMatchObject([
        { outcome: "failed", ruleId: "perception/svg-text-contrast" },
      ]);

      const zeroSize = yield* lint(
        svgDoc(
          `<text id="a" x="24" y="60" fill="#bbb">HHHH</text>`,
          'role="img" aria-label="Chart" style="width:0;height:0"'
        )
      );

      expect(zeroSize).toEqual([]);

      const covered = yield* lint(
        svgDoc(
          `<text id="a" x="24" y="60" fill="#bbb">HHHH</text><rect width="200" height="100" fill="white"/>`
        )
      );

      expect(covered).toEqual([]);
    })
  );
});

describe("SVG overlap geometry, vertical labels, and HTML tables (#8, #9)", () => {
  effectTest(
    "handles 5-degree SAT, omits inflated rotated area, splits wrapped tspans, and flags aligned vertical rows as cantTell",
    Effect.gen(function* checkGeometryAndRotation() {
      const rotate5 = yield* lint(
        svgDoc(
          `<text id="a" transform="translate(95 25) rotate(5)">Tuesday</text><text id="b" transform="translate(95 25) rotate(5) translate(0 22)">Monday</text>`
        )
      );

      expect(rotate5).toEqual([]);

      const rotate45 = yield* lint(
        svgDoc(
          `<text id="a" transform="translate(95 25) rotate(45)">Tuesday</text><text id="b" transform="translate(95 25) rotate(45)">Monday</text>`
        )
      );

      const overlap = rotate45.find(
        (item) => item.ruleId === "layout/label-overlap"
      );

      expect(overlap?.outcome).toBe("failed");
      expect(overlap?.message).not.toContain("px²");

      const wrapped = yield* lint(
        svgDoc(
          `<text id="a" x="24" y="60" fill="black"><tspan>West</tspan><tspan x="24" dy="56">East</tspan></text><text id="b" x="24" y="88">North</text>`
        )
      );

      expect(wrapped).toEqual([]);

      const loneHeader = yield* lint(
        svgDoc(
          `<text transform="translate(24 130) rotate(-90)" text-anchor="middle">Output (MW)</text>`
        )
      );

      expect(loneHeader).toEqual([]);

      const verticalPair = yield* lint(
        svgDoc(
          `<text transform="translate(25 90) rotate(-90)" text-anchor="middle">Zone 1</text><text transform="translate(70 90) rotate(-90)" text-anchor="middle">Zone 2</text>`
        )
      );

      expect(verticalPair).toHaveLength(2);
      expect(
        verticalPair.every(
          (item) =>
            item.ruleId === "layout/no-steep-rotated-labels" &&
            item.outcome === "cantTell"
        )
      ).toBe(true);
    })
  );

  effectTest(
    "measures visible HTML header text ranges and effective numeric cell styles without hidden-text leakage",
    Effect.gen(function* checkHtmlTables() {
      const headersTable = `<table><tr><th id="first">Operating revenue</th><th id="second">Operating expenses</th></tr><tr><td>Reported</td><td>Estimated</td></tr></table>`;

      const tight = yield* lint(
        htmlDoc(
          headersTable,
          `table{table-layout:fixed;width:240px;margin-left:240px}th{white-space:nowrap;text-align:center}`
        )
      );

      expect(tight).toMatchObject([
        { outcome: "failed", ruleId: "layout/label-overlap" },
      ]);

      const shiftedBoxes = yield* lint(
        htmlDoc(
          headersTable,
          `table{table-layout:fixed;width:540px;margin-left:240px}th{white-space:nowrap;text-align:center}th+th{transform:translateX(-40px)}`
        )
      );

      expect(shiftedBoxes).toEqual([]);

      const clippedHeaders = yield* lint(
        htmlDoc(
          headersTable,
          `table{table-layout:fixed;width:240px;margin-left:240px}th{white-space:nowrap;text-align:center}th{overflow:hidden;text-overflow:ellipsis}`
        )
      );

      expect(clippedHeaders).toEqual([]);

      const childStyled = yield* lint(
        htmlDoc(
          cellsTable((v) => `<div>${v}</div>`),
          `td div{text-align:right;font-variant-numeric:tabular-nums}`
        )
      );

      expect(childStyled).toEqual([]);

      const childOverride = yield* lint(
        htmlDoc(
          cellsTable((v) => `<div>${v}</div>`),
          `td,th{text-align:right;font-variant-numeric:tabular-nums}td div{text-align:left;font-variant-numeric:normal}`
        )
      );

      expect(
        childOverride.filter(
          (item) => item.ruleId === "table/numeric-right-align"
        )
      ).toHaveLength(2);
      expect(
        childOverride.filter((item) => item.ruleId === "table/tabular-nums")
      ).toHaveLength(2);

      const flexCell = yield* lint(
        htmlDoc(
          cellsTable((v) => `<div>${v}</div>`),
          `td,th{text-align:right;font-variant-numeric:tabular-nums}td div{display:flex;justify-content:flex-start}`
        )
      );

      expect(flexCell).toHaveLength(2);
      expect(
        flexCell.every(
          (item) =>
            item.ruleId === "table/numeric-right-align" &&
            item.outcome === "cantTell"
        )
      ).toBe(true);

      const rtlCell = yield* lint(
        htmlDoc(
          cellsTable((v) => v),
          `td{direction:rtl;text-align:start;font-variant-numeric:tabular-nums}`
        )
      );

      expect(rtlCell).toEqual([]);

      const hiddenDigit = yield* lint(
        htmlDoc(cellsTable((v) => `${v}<span hidden>9</span>`))
      );

      expect(hiddenDigit.every((item) => !item.message.includes("1.009"))).toBe(
        true
      );
      expect(hiddenDigit).toHaveLength(4);

      const hiddenUnit = yield* lint(
        htmlDoc(cellsTable((v) => `${v}<span hidden>USD</span>`))
      );

      expect(hiddenUnit).toHaveLength(4);
    })
  );
});
