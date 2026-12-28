import { afterAll, beforeAll, describe, expect } from "bun:test";

import { effectTest } from "@xvx/core/testing";
import { Effect, Layer } from "effect";
import { chromium } from "playwright";
import type { Browser } from "playwright";

import { ChromeBrowser } from "./browser.ts";
import { lintRenderedHtml } from "./lint-rendered.ts";

const OUTLINE = `<path d="M10,10 L190,10 L190,90 Z" />`;

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true });
}, 30_000);

afterAll(async () => {
  await browser.close();
});

const svg = (id: string, body: string, size = 'width="200" height="100"') =>
  `<svg id="${id}" role="img" aria-label="Figure" ${size}>${body}</svg>`;

const glyph = (id: string, paint = "") =>
  `<defs><path id="${id}" d="M0 0 L100 0 L100 90 Z" ${paint} /></defs>`;

const findUninspectable = (body: string) =>
  lintRenderedHtml(
    `<!doctype html><html lang="en"><head><title>Fixture</title><style>.unpainted { fill: none; stroke: none; }</style></head><body><main><h1>Fixture</h1>${body}</main></body></html>`,
    "figures.html"
  ).pipe(
    Effect.provide(Layer.succeed(ChromeBrowser, ChromeBrowser.of({ browser }))),
    Effect.map((diagnostics) =>
      diagnostics.flatMap((item) =>
        item.ruleId === "render/uninspectable-figure"
          ? [item.location.selector]
          : []
      )
    )
  );

describe("render/uninspectable-figure applicability", () => {
  effectTest(
    "reports chart-sized figures inside links and buttons but skips their icons",
    Effect.gen(function* checkLinkedFigures() {
      const icon = 'width="16" height="16"';
      const dataUri = `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E`;

      expect(
        yield* findUninspectable(`
          <a href="#details"><canvas id="canvas" role="img" aria-label="Chart" width="200" height="100"></canvas></a>
          <a href="#details">${svg("outlined", OUTLINE)}</a>
          <a href="#details"><img id="image" alt="Chart" width="200" height="100" src="${dataUri}" /></a>
          <button type="button">${svg("button-chart", OUTLINE)}</button>
          <a href="#details">${svg("link-icon", OUTLINE, icon)}<canvas ${icon}></canvas><img alt="Icon" ${icon} src="${dataUri}" /></a>
          <button type="button">${svg("button-icon", OUTLINE, icon)}</button>
          <a href="#details" aria-hidden="true" tabindex="-1">${svg("hidden", OUTLINE)}</a>`)
      ).toEqual(["#canvas", "#outlined", "#image", "#button-chart"]);
    })
  );

  effectTest(
    "ignores unpainted paths and reports painted ones",
    Effect.gen(function* checkPathPaint() {
      const paths = {
        "clear-alpha": `fill="rgb(0 0 0 / 0)" stroke="#00000000"`,
        "clear-class": `class="unpainted"`,
        "clear-keyword": `fill="transparent" stroke="transparent"`,
        "clear-none": `fill="none" stroke="none"`,
        "clear-opacity": `fill-opacity="0" stroke="#111111" stroke-opacity="0"`,
        "clear-width": `fill="none" stroke="#111111" stroke-width="0"`,
        "painted-fill": `fill="#111111"`,
        "painted-gradient": `fill="url(#gradient)"`,
        "painted-stroke": `fill="none" stroke="#111111"`,
        "painted-stroke-percent": `fill="none" stroke="#111111" stroke-width="2%"`,
      };

      expect(
        yield* findUninspectable(
          Object.entries(paths)
            .map(([id, paint]) =>
              svg(id, `<path d="M0 0 L100 0 L100 90 Z" ${paint} />`)
            )
            .join("")
        )
      ).toEqual([
        "#painted-fill",
        "#painted-gradient",
        "#painted-stroke",
        "#painted-stroke-percent",
      ]);
    })
  );

  effectTest(
    "resolves <use> paint from the target first and the instance second",
    Effect.gen(function* checkUsePaint() {
      expect(
        yield* findUninspectable(`
          ${svg("target-none", `${glyph("a", 'fill="none" stroke="none"')}<use href="#a" />`)}
          ${svg("target-class", `${glyph("b", 'class="unpainted"')}<use href="#b" />`)}
          ${svg("use-none", `${glyph("c")}<use href="#c" fill="none" />`)}
          ${svg("use-painted", `<g fill="none">${glyph("d")}</g><use href="#d" fill="#111111" />`)}
          ${svg("target-painted", `${glyph("e", 'fill="#111111"')}<use href="#e" fill="none" />`)}
          ${svg("nested-none", `${glyph("f")}<defs><g id="word"><use href="#f" /></g></defs><use href="#word" fill="none" />`)}
          ${svg("nested-mixed", `${glyph("g")}<defs><g id="pair"><use href="#g" fill="none" /><use href="#g" /></g></defs><use href="#pair" />`)}`)
      ).toEqual(["#use-painted", "#target-painted", "#nested-mixed"]);
    })
  );
});
