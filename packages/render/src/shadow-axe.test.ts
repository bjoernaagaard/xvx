import { afterAll, beforeAll, describe, expect } from "bun:test";

import type { Diagnostic } from "@xvx/core";
import { effectTest } from "@xvx/core/testing";
import { Effect, Layer } from "effect";
import { chromium } from "playwright";
import type { Browser } from "playwright";

import { ChromeBrowser } from "./browser.ts";
import { lintRenderedHtml } from "./lint-rendered.ts";
import { lintRenderedPage } from "./page-audit.ts";

const CONTRAST = "perception/svg-text-contrast";
const OVERLAP = "layout/label-overlap";
const UNINSPECTABLE = "render/uninspectable-figure";
const URI = "shadow.html";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true });
}, 30_000);

afterAll(async () => {
  await browser.close();
});

const wrap = (body: string) =>
  `<!doctype html><html lang="en"><head><title>Fixture</title></head><body style="background:#ffffff;margin:0"><main><h1>Fixture</h1>${body}</main></body></html>`;

const host = (id: string, body: string, light = "") =>
  `<div id="${id}"><template shadowrootmode="open">${body}</template>${light}</div>`;

const svg = (body: string, attributes = "") =>
  `<svg role="img" aria-label="Chart" width="300" height="100" ${attributes}>${body}</svg>`;

const text = (id: string, fill: string, x = 10, y = 25) =>
  `<text id="${id}" x="${x}" y="${y}" fill="${fill}" font-size="14">Label</text>`;

const lintHtml = (body: string) =>
  lintRenderedHtml(wrap(body), URI).pipe(
    Effect.provide(Layer.succeed(ChromeBrowser, ChromeBrowser.of({ browser })))
  );

const openPage = (body: string) =>
  Effect.map(
    Effect.acquireRelease(
      Effect.promise(async () => {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.setContent(wrap(body));

        return { context, page };
      }),
      ({ context }) =>
        Effect.promise(async () => {
          await context.close();
        })
    ),
    ({ page }) => page
  );

const selectorsFor = (diagnostics: readonly Diagnostic[], ruleId: string) =>
  diagnostics.flatMap((item) =>
    item.ruleId === ruleId ? [item.location.selector] : []
  );

describe("open shadow roots", () => {
  effectTest(
    "reports defects in the clean-room fixture, nested roots, and shadow tables with piercing selectors",
    Effect.gen(function* checkShadowDefects() {
      const diagnostics = yield* lintHtml(
        `${svg(text("light", "#111111"))}${host(
          "host",
          `<figure>${svg(`${text("a", "#eeeeee")}${text("b", "#eeeeee", 16)}`)}<canvas id="canvas" width="200" height="100"></canvas></figure>
          <svg id="unnamed" width="100" height="100"><rect width="100" height="100" /></svg>
          <table><thead><tr><th scope="col">Revenue</th></tr></thead><tbody><tr><td id="cell">1,234</td></tr></tbody></table>
          ${host("inner", svg(text("deep", "#eeeeee")))}`
        )}`
      );

      expect(selectorsFor(diagnostics, CONTRAST)).toEqual([
        "#host >>> #a",
        "#host >>> #b",
        "#host >>> #inner >>> #deep",
      ]);
      expect(selectorsFor(diagnostics, OVERLAP)).toEqual([
        "#host >>> #a & #host >>> #b",
      ]);
      expect(selectorsFor(diagnostics, UNINSPECTABLE)).toEqual([
        "#host >>> #canvas",
      ]);
      expect(selectorsFor(diagnostics, "table/numeric-right-align")).toEqual([
        "#host >>> #cell",
      ]);
      expect(selectorsFor(diagnostics, "a11y/svg-img-alt")).toEqual([
        "#host >>> #unnamed",
      ]);
    })
  );

  effectTest(
    "resolves backgrounds and opacity through shadow hosts, slots, and SVG underlays",
    Effect.gen(function* checkShadowBackgrounds() {
      const diagnostics = yield* lintHtml(`
        <div style="background:#111111">${host("dark", svg(`${text("light-ok", "#ffffff")}${text("dark-bad", "#222222", 150)}`))}</div>
        ${host("slotted", `<div style="background:#111111"><slot></slot></div>`, svg(`${text("slot-ok", "#ffffff")}${text("slot-bad", "#222222", 150)}`))}
        <div style="opacity:0.1">${host("faded", svg(text("faded-bad", "#111111")))}</div>
        <div style="opacity:0">${host("hidden", `${svg(text("ghost", "#eeeeee"))}<canvas></canvas>`)}</div>
        ${host(
          "underlay",
          svg(
            `<defs><clipPath id="clip"><rect width="100" height="100" /></clipPath></defs><rect width="300" height="100" fill="#111111" clip-path="url(#clip)" />${text("on-rect-ok", "#ffffff")}${text("clipped-bad", "#ffffff", 150)}`
          )
        )}`);

      expect(selectorsFor(diagnostics, CONTRAST)).toEqual([
        "#slot-bad",
        "#dark >>> #dark-bad",
        "#faded >>> #faded-bad",
        "#underlay >>> #clipped-bad",
      ]);
      expect(selectorsFor(diagnostics, UNINSPECTABLE)).toEqual([]);
    })
  );

  effectTest(
    "classifies shadow figures by tree-local glyph references and decorative hosts",
    Effect.gen(function* checkShadowFigures() {
      const outline = `<path d="M10,10 L190,10 L190,90 Z" />`;
      const glyph = `<defs><path id="glyph" d="M0,0 L40,0 L40,40 Z" /></defs><use href="#glyph" x="10" y="10" />`;

      const diagnostics = yield* lintHtml(`
        <svg width="0" height="0" aria-hidden="true"><defs><rect id="glyph" width="40" height="40" /></defs></svg>
        ${host("outlined", svg(outline, 'id="figure"'))}
        ${host("glyphs", svg(glyph, 'id="figure"'))}
        ${host("labelled", svg(`<path d="M10,60 L190,60 L190,90 Z" />${text("ok", "#111111")}`))}
        <div aria-hidden="true">${host("decorative", `${svg(outline)}<canvas></canvas>`)}</div>
        <button type="button" aria-label="Go">${host("icon", svg(outline))}</button>`);

      expect(selectorsFor(diagnostics, UNINSPECTABLE)).toEqual([
        "#outlined >>> #figure",
        "#glyphs >>> #figure",
      ]);
    })
  );

  effectTest(
    "keeps rootSelector scoping across shadow boundaries",
    Effect.gen(function* checkShadowScoping() {
      const defects = `${svg(text("pale", "#eeeeee"))}<canvas id="canvas"></canvas>`;

      const page = yield* openPage(
        `${host("out", defects)}<section id="fig">${host("in", defects)}</section>`
      );

      for (const rootSelector of ["#fig", "#in"]) {
        const scoped = yield* lintRenderedPage(page, {
          rootSelector,
          uri: URI,
        });

        expect(selectorsFor(scoped, CONTRAST)).toEqual(["#in >>> #pale"]);
        expect(selectorsFor(scoped, UNINSPECTABLE)).toEqual([
          "#in >>> #canvas",
        ]);
      }
    })
  );
});

describe("caller window.axe descriptors", () => {
  effectTest(
    "audits past accessor, read-only, and non-configurable descriptors and restores each one",
    Effect.gen(function* checkDescriptors() {
      for (const define of [
        `let value = old; Object.defineProperty(window, "axe", { configurable: true, get() { return value; }, set(next) { writes += 1; value = next; } });`,
        `Object.defineProperty(window, "axe", { configurable: true, value: old });`,
        `Object.defineProperty(window, "axe", { configurable: true, enumerable: true, writable: true, value: old });`,
        `let value = old; Object.defineProperty(window, "axe", { get() { return value; }, set(next) { value = next; } });`,
        `Object.defineProperty(window, "axe", { value: old, writable: true });`,
      ]) {
        const page = yield* openPage(
          `<canvas id="canvas"></canvas><script>var old = {}; var writes = 0; { ${define} } var before = Object.getOwnPropertyDescriptor(window, "axe");</script>`
        );

        const diagnostics = yield* lintRenderedPage(page, { uri: URI });

        const restored = yield* Effect.promise(
          async () =>
            await page.evaluate(
              `(() => { const after = Object.getOwnPropertyDescriptor(window, "axe"); return window.axe === old && writes === 0 && Object.keys(before).every((key) => before[key] === after[key]); })()`
            )
        );

        expect(selectorsFor(diagnostics, UNINSPECTABLE)).toEqual(["#canvas"]);
        expect(restored).toBe(true);
      }
    })
  );

  effectTest(
    "fails with a typed error when window.axe can be neither replaced nor removed",
    Effect.gen(function* checkLockedAxe() {
      const page = yield* openPage(
        `<script>Object.defineProperty(window, "axe", { value: {} });</script>`
      );

      const failure = yield* lintRenderedPage(page, { uri: URI }).pipe(
        Effect.flip
      );

      expect(failure._tag).toBe("RenderLintError");
      expect(failure.stage).toBe("axe");
    })
  );
});
