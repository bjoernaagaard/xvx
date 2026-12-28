import { afterAll, beforeAll, describe, expect } from "bun:test";

import type { Diagnostic } from "@xvx/core";
import { effectTest } from "@xvx/core/testing";
import { Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { chromium } from "playwright";
import type { Browser, BrowserContextOptions } from "playwright";

import { ChromeBrowser } from "./browser.ts";
import { lintRenderedHtml } from "./lint-rendered.ts";
import { lintRenderedPage } from "./page-audit.ts";

const UNINSPECTABLE = "render/uninspectable-figure";
const CONTRAST = "perception/svg-text-contrast";
const OVERFLOW = "dashboard/no-horizontal-overflow";
const URI = "page.html";
const FIXTURE_URL = "https://fixture.invalid/";

const STRICT_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true });
}, 30_000);

afterAll(async () => {
  await browser.close();
});

const openPage = (html: string | null, options: BrowserContextOptions = {}) =>
  Effect.map(
    Effect.acquireRelease(
      Effect.promise(async () => {
        const context = await browser.newContext(options);
        const page = await context.newPage();

        if (html !== null) {
          await page.setContent(html);
        }

        return { context, page };
      }),
      ({ context }) =>
        Effect.promise(async () => {
          await context.close();
        })
    ),
    ({ page }) => page
  );

const wrap = (body: string) =>
  `<!doctype html><html lang="en"><head><title>Fixture</title></head><body style="background:#ffffff;margin:0"><main><h1>Fixture</h1>${body}</main></body></html>`;

const selectorsFor = (diagnostics: readonly Diagnostic[], ruleId: string) =>
  diagnostics.flatMap((item) =>
    item.ruleId === ruleId ? [item.location.selector] : []
  );

const lintHtml = (body: string) =>
  lintRenderedHtml(wrap(body), URI).pipe(
    Effect.provide(Layer.succeed(ChromeBrowser, ChromeBrowser.of({ browser })))
  );

const DEFECTS = (prefix: string) => `
  <img id="${prefix}-img" src="data:image/png;base64,AA==" />
  <svg id="${prefix}-svg" role="img" aria-label="Chart" width="300" height="80">
    <text id="${prefix}-pale" x="10" y="20" fill="#eeeeee" font-size="14">Pale</text>
    <text id="${prefix}-a" x="10" y="60" fill="#111111" font-size="14">Overlap</text>
    <text id="${prefix}-b" x="20" y="60" fill="#111111" font-size="14">Collide</text>
    <text id="${prefix}-steep" x="150" y="70" fill="#111111" font-size="14" transform="rotate(-60 150 70)">Steep</text>
  </svg>
  <table><thead><tr><th scope="col">Revenue</th></tr></thead><tbody><tr><td id="${prefix}-cell" style="text-align:left">1,234</td></tr></tbody></table>
  <canvas id="${prefix}-canvas" width="200" height="100"></canvas>`;

const CLEAN_FIGURE = `<svg id="clean-svg" role="img" aria-label="Clean" width="200" height="40"><text id="clean-text" x="10" y="20" fill="#111111" font-size="14">Clean</text></svg>`;

describe("lintRenderedPage scoping", () => {
  effectTest(
    "reports every defect without a root and only in-root defects with one",
    Effect.gen(function* checkScoping() {
      const page = yield* openPage(
        wrap(
          `<header>${DEFECTS("out")}</header><section id="fig">${DEFECTS("in")}</section><section id="clean">${CLEAN_FIGURE}</section><footer>${DEFECTS("after")}<div style="width:3000px">wide</div></footer>`
        )
      );

      const all = yield* lintRenderedPage(page, { uri: URI });

      const scoped = yield* lintRenderedPage(page, {
        rootSelector: "#fig",
        uri: URI,
      });

      const clean = yield* lintRenderedPage(page, {
        rootSelector: "#clean",
        uri: URI,
      });

      const expectedRules = [
        "a11y/image-alt",
        "layout/label-overlap",
        "layout/no-steep-rotated-labels",
        CONTRAST,
        "table/numeric-right-align",
        "table/tabular-nums",
        UNINSPECTABLE,
      ];

      for (const ruleId of expectedRules) {
        expect(selectorsFor(all, ruleId)).toHaveLength(3);

        const [selector, ...others] = selectorsFor(scoped, ruleId);
        expect(selector).toStartWith("#in-");
        expect(others).toEqual([]);
      }

      expect(selectorsFor(all, OVERFLOW)).toEqual(["html"]);
      expect(selectorsFor(scoped, OVERFLOW)).toEqual([]);
      expect(clean).toEqual([]);
    })
  );

  effectTest(
    "accepts an SVG as its own root and deduplicates nested and multiple matches",
    Effect.gen(function* checkRootMatches() {
      const page = yield* openPage(
        wrap(
          `<div class="fig" id="outer"><div class="fig">${DEFECTS("one")}</div></div><div class="fig">${DEFECTS("two")}</div><canvas id="stray"></canvas>`
        )
      );

      const multiple = yield* lintRenderedPage(page, {
        rootSelector: ".fig",
        uri: URI,
      });

      const svgRoot = yield* lintRenderedPage(page, {
        rootSelector: "#two-svg",
        uri: URI,
      });

      expect(selectorsFor(multiple, CONTRAST)).toEqual([
        "#one-pale",
        "#two-pale",
      ]);
      expect(selectorsFor(multiple, UNINSPECTABLE)).toEqual([
        "#one-canvas",
        "#two-canvas",
      ]);
      expect(selectorsFor(svgRoot, CONTRAST)).toEqual(["#two-pale"]);
      expect(selectorsFor(svgRoot, UNINSPECTABLE)).toEqual([]);
    })
  );

  effectTest(
    "resolves backgrounds from ancestors and SVG shapes when text precedes the root",
    Effect.gen(function* checkBackgrounds() {
      const page = yield* openPage(
        wrap(`${CLEAN_FIGURE}<div style="background:#111111"><div id="fig">
          <svg role="img" aria-label="Chart" width="400" height="60">
            <text id="light-on-ancestor" x="10" y="30" fill="#ffffff" font-size="14">Light</text>
            <text id="dark-on-ancestor" x="90" y="30" fill="#222222" font-size="14">Dark</text>
            <rect x="200" width="200" height="60" fill="#ffffff" />
            <text id="dark-on-rect" x="210" y="30" fill="#111111" font-size="14">Dark</text>
            <text id="light-on-rect" x="300" y="30" fill="#ffffff" font-size="14">Light</text>
          </svg></div></div>`)
      );

      const diagnostics = yield* lintRenderedPage(page, {
        rootSelector: "#fig",
        uri: URI,
      });

      expect(selectorsFor(diagnostics, CONTRAST)).toEqual([
        "#dark-on-ancestor",
        "#light-on-rect",
      ]);
    })
  );

  effectTest(
    "measures overflow on the scoped root instead of the document",
    Effect.gen(function* checkRootOverflow() {
      const page = yield* openPage(
        wrap(
          `<div id="fig" style="width:200px;overflow:hidden"><div style="width:500px">Wide</div></div>`
        )
      );

      const all = yield* lintRenderedPage(page, { uri: URI });

      const scoped = yield* lintRenderedPage(page, {
        rootSelector: "#fig",
        uri: URI,
      });

      expect(selectorsFor(all, OVERFLOW)).toEqual([]);
      expect(selectorsFor(scoped, OVERFLOW)).toEqual(["#fig"]);
      expect(
        scoped.find((item) => item.ruleId === OVERFLOW)?.message
      ).toContain("500px content in 200px container");
    })
  );

  effectTest(
    "fails cleanly for empty, invalid, and unmatched root selectors",
    Effect.gen(function* checkBadSelectors() {
      const page = yield* openPage(wrap(DEFECTS("in")));

      for (const [rootSelector, reason] of [
        ["", "must not be empty"],
        [" \n ", "must not be empty"],
        ["#fig[", "not a valid CSS selector"],
        ["text=Pale", "not a valid CSS selector"],
        ["#missing", "matched no elements"],
      ] as const) {
        const error = yield* lintRenderedPage(page, {
          rootSelector,
          uri: URI,
        }).pipe(Effect.flip);

        expect(error._tag).toBe("RenderLintError");
        expect(error.stage).toBe("inspect");
        expect(error.cause).toContain(reason);
      }
    })
  );
});

describe("lintRenderedPage caller page", () => {
  effectTest(
    "leaves the URL, viewport, routes, DOM, scroll, and openness untouched on a strict-CSP page",
    Effect.gen(function* checkCallerState() {
      const page = yield* openPage(null, {
        viewport: { height: 400, width: 500 },
      });

      let openedPages = 0;
      let navigations = 0;

      const readState = async () =>
        await page.evaluate(() => ({
          hasAxe: "axe" in window,
          html: document.documentElement.outerHTML,
          scrollY: window.scrollY,
        }));

      const before = yield* Effect.promise(async () => {
        await page.route("**/*", async (route) => {
          await route.fulfill({
            body: wrap(
              `${DEFECTS("in")}<div style="height:2000px"></div><canvas id="low"></canvas>`
            ),
            contentType: "text/html",
            headers: { "content-security-policy": STRICT_CSP },
          });
        });
        await page.goto(FIXTURE_URL);
        await page.evaluate(() => {
          window.scrollTo(0, 120);
        });

        return await readState();
      });

      page.context().on("page", () => {
        openedPages += 1;
      });
      page.on("framenavigated", () => {
        navigations += 1;
      });

      const diagnostics = yield* lintRenderedPage(page, { uri: URI });
      const after = yield* Effect.promise(readState);

      expect(selectorsFor(diagnostics, UNINSPECTABLE)).toEqual([
        "#in-canvas",
        "#low",
      ]);
      expect(selectorsFor(diagnostics, "a11y/image-alt")).toEqual(["#in-img"]);
      expect(before.scrollY).toBe(120);
      expect(before.hasAxe).toBe(false);
      expect(after).toEqual(before);
      expect(openedPages).toBe(0);
      expect(navigations).toBe(0);
      expect(page.isClosed()).toBe(false);
      expect(page.url()).toBe(FIXTURE_URL);
      expect(page.viewportSize()).toEqual({ height: 400, width: 500 });

      const reloaded = yield* Effect.promise(async () => {
        const response = await page.reload();

        return response?.status();
      });

      expect(reloaded).toBe(200);
    })
  );

  effectTest(
    "restores a preloaded window.axe and its configuration, including after a failed audit",
    Effect.gen(function* checkPreloadedAxe() {
      const page = yield* openPage(
        wrap(
          `${DEFECTS("in")}<svg id="unnamed" width="100" height="100"><rect width="100" height="100" /></svg><script>window.axe = { marker: "caller", configure() { throw new Error("caller axe used"); } }; window.callerAxe = window.axe;</script>`
        )
      );

      const readAxe = Effect.promise(
        async () => await page.evaluate("window.axe === window.callerAxe")
      );

      const diagnostics = yield* lintRenderedPage(page, { uri: URI });
      expect(selectorsFor(diagnostics, "a11y/svg-img-alt")).toEqual([
        "#unnamed",
      ]);
      expect(yield* readAxe).toBe(true);

      yield* Effect.promise(
        async () =>
          await page.evaluate("Element.prototype.checkVisibility = null")
      );

      const failure = yield* lintRenderedPage(page, { uri: URI }).pipe(
        Effect.flip
      );

      expect(failure.stage).toBe("inspect");
      expect(yield* readAxe).toBe(true);
    })
  );

  effectTest(
    "audits about:blank, an empty body, and a browser.newPage() page",
    Effect.gen(function* checkBlankPages() {
      const blank = yield* openPage(null);
      const empty = yield* openPage(wrap(""));

      const owned = yield* Effect.acquireRelease(
        Effect.promise(async () => await browser.newPage()),
        (page) =>
          Effect.promise(async () => {
            await page.close();
          })
      );

      const blankDiagnostics = yield* lintRenderedPage(blank, { uri: URI });

      expect(blankDiagnostics.map((item) => item.ruleId).toSorted()).toEqual([
        "a11y/document-title",
        "a11y/html-has-lang",
      ]);
      expect(blank.url()).toBe("about:blank");
      expect(
        yield* lintRenderedPage(blank, { rootSelector: "body", uri: URI })
      ).toEqual([]);
      expect(yield* lintRenderedPage(empty, { uri: URI })).toEqual([]);
      expect(yield* lintRenderedPage(owned, { uri: URI })).toEqual(
        blankDiagnostics
      );
    })
  );

  effectTest(
    "audits cross-origin child frames and closes only its own merge page",
    Effect.gen(function* checkFrames() {
      const page = yield* openPage(
        wrap(
          `<iframe id="child" title="Child" src="data:text/html,<html lang=en><title>c</title><img src=x>"></iframe>`
        )
      );

      const diagnostics = yield* lintRenderedPage(page, { uri: URI });

      expect(selectorsFor(diagnostics, "a11y/image-alt")).toEqual([
        "#child img",
      ]);
      expect(page.context().pages()).toEqual([page]);
      expect(page.isClosed()).toBe(false);
    })
  );

  effectTest(
    "fails with a timeout when the page never yields and with a typed error when it is closed",
    Effect.gen(function* checkUnresponsivePages() {
      const hung = yield* openPage(wrap(""));
      const closed = yield* openPage(wrap(""));

      yield* Effect.promise(async () => {
        await closed.close();
        await hung.evaluate(() => {
          setTimeout(() => {
            for (;;) {
              document.title = "busy";
            }
          }, 0);
        });
      });

      const audit = yield* lintRenderedPage(hung, { uri: URI }).pipe(
        Effect.flip,
        Effect.forkChild({ startImmediately: true })
      );

      yield* TestClock.adjust("15 seconds");
      const timeout = yield* Fiber.join(audit);
      expect(timeout.stage).toBe("timeout");

      const failure = yield* lintRenderedPage(closed, { uri: URI }).pipe(
        Effect.flip
      );

      expect(failure._tag).toBe("RenderLintError");
    })
  );
});

const GLYPHS = `<defs><path id="DejaVuSans-31" d="M 0 0 L 40 0 L 40 60 L 0 60 z" transform="scale(0.5)" /></defs>`;
const OUTLINE = `<path d="M10,10 L190,10 L190,90 Z" fill="#111111" />`;
const SVG_URI = `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='100'%3E%3Ctext y='20'%3EA%3C/text%3E%3C/svg%3E`;

const svgFigure = (id: string, body: string, attributes = "") =>
  `<svg id="${id}" role="img" aria-label="Figure" width="200" height="100" ${attributes}>${body}</svg>`;

describe("render/uninspectable-figure", () => {
  effectTest(
    "emits cantTell notes for canvas, SVG data images, and path-outlined SVGs",
    Effect.gen(function* checkUninspectable() {
      const diagnostics = yield* lintHtml(`
        <canvas id="canvas" width="200" height="100"></canvas>
        <img id="data-svg" alt="Chart" src="${SVG_URI}" />
        <img id="data-svg-upper" alt="Chart" width="200" height="100" src="${SVG_URI.replace("data:image/svg+xml", "DATA:image/SVG+XML;charset=utf-8")}" />
        ${svgFigure("direct-path", OUTLINE)}
        ${svgFigure("matplotlib", `<g transform="translate(10 80) scale(1 -1)">${GLYPHS}<use xlink:href="#DejaVuSans-31" /></g>`)}
        ${svgFigure("symbol-glyph", `<defs><symbol id="glyph" overflow="visible"><path d="M0,0 L40,0 L40,40 Z" /></symbol><g id="word"><use href="#glyph" /></g></defs><use href="#word" x="20" y="20" />`)}
        ${svgFigure("hidden-text", `${OUTLINE}<text x="10" y="30" fill="none">Searchable</text><text x="10" y="60" style="display:none">Gone</text><defs><text>Unused</text></defs>`)}
        ${svgFigure("small-units", OUTLINE, 'viewBox="0 0 10 10" preserveAspectRatio="none"')}`);

      const figures = diagnostics.filter(
        (item) => item.ruleId === UNINSPECTABLE
      );

      expect(figures.map((item) => item.location.selector)).toEqual([
        "#canvas",
        "#data-svg",
        "#data-svg-upper",
        "#direct-path",
        "#matplotlib",
        "#symbol-glyph",
        "#hidden-text",
        "#small-units",
      ]);
      expect(
        figures.every(
          (item) => item.outcome === "cantTell" && item.severity === "note"
        )
      ).toBe(true);
    })
  );

  effectTest(
    "stays silent for labelled, decorative, icon, hidden, raster, and path-free figures",
    Effect.gen(function* checkInspectable() {
      const label = `<text x="10" y="50" fill="#111111" font-size="14">Label</text>`;

      const diagnostics = yield* lintHtml(`
        ${svgFigure("labelled", `<path d="M10,60 L190,60 L190,90 Z" />${label}`)}
        ${svgFigure("nested-label", `<path d="M10,60 L190,60 L190,90 Z" /><svg width="200" height="60">${label}</svg>`)}
        ${svgFigure("bars", `<rect width="40" height="80" />`)}
        ${svgFigure("unused-defs", `${GLYPHS}<clipPath id="clip"><path d="M0,0 L9,0 L9,9 Z" /></clipPath><use href="#cycle" /><g id="cycle"><use href="#cycle" /></g><rect width="40" height="80" />`)}
        <div aria-hidden="true"><canvas></canvas><svg width="200" height="100">${OUTLINE}</svg><img src="${SVG_URI}" /></div>
        <canvas role="presentation"></canvas>
        <canvas role="none"></canvas>
        <svg role="presentation" width="200" height="100">${OUTLINE}</svg>
        <img role="none" src="${SVG_URI}" />
        <img alt="" src="${SVG_URI}" />
        <button type="button" aria-label="Go"><svg width="64" height="64">${OUTLINE}</svg><canvas width="64" height="64"></canvas><img alt="Go" width="64" height="64" src="${SVG_URI}" /></button>
        <a href="#top" aria-label="Top"><svg width="64" height="64">${OUTLINE}</svg></a>
        <svg role="img" aria-label="Icon" width="32" height="32"><path d="M0,0 L30,0 L30,30 Z" /></svg>
        <svg role="img" aria-label="Scaled icon" width="64" height="64" viewBox="0 0 24 24"><path d="M0,0 L20,0 L20,20 Z" /></svg>
        <canvas style="display:none"></canvas>
        <canvas style="visibility:hidden"></canvas>
        <div style="opacity:0"><canvas></canvas></div>
        <canvas width="0" height="0"></canvas>
        <img alt="Raster" width="200" height="100" src="data:image/png;base64,iVBORw0KGgo=" />`);

      expect(selectorsFor(diagnostics, UNINSPECTABLE)).toEqual([]);
    })
  );
});
