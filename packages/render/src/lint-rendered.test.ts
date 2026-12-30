import { afterAll, beforeAll, describe, expect } from "bun:test";

import { effectTest } from "@xvx/core/testing";
import { Effect, Layer } from "effect";
import { chromium } from "playwright";
import type { Browser } from "playwright";

import { ChromeBrowser } from "./browser.ts";
import { lintRenderedHtml } from "./lint-rendered.ts";

let sharedBrowser: Browser | undefined;
let browserLayer: Layer.Layer<ChromeBrowser>;
let externalHitCount = 0;
let serverUrl = "";
let server: ReturnType<typeof Bun.serve> | undefined;

beforeAll(async () => {
  sharedBrowser = await chromium.launch({
    channel: "chrome",
    chromiumSandbox: true,
  });

  browserLayer = Layer.succeed(
    ChromeBrowser,
    ChromeBrowser.of({ browser: sharedBrowser })
  );

  server = Bun.serve({
    fetch: () => {
      externalHitCount += 1;

      return new Response("blocked", { status: 200 });
    },
    hostname: "127.0.0.1",
    port: 0,
  });

  serverUrl = `http://127.0.0.1:${server.port}/pixel.png`;
}, 30_000);

afterAll(async () => {
  if (sharedBrowser !== undefined) {
    await sharedBrowser.close();
  }

  if (server !== undefined) {
    await server.stop(true);
  }
});

describe("lintRenderedHtml", () => {
  effectTest(
    "detects overlap, dark-on-dark below fold, fill-opacity/ancestor opacity, steep rotation, multiple axe nodes, dangling aria-labelledby, overflow, and table defects",
    Effect.gen(function* checkRenderedDefects() {
      const html = `<!doctype html>
<html lang="en">
  <head><title>Defective Fixture</title></head>
  <body style="background:#ffffff">
    <main>
      <h1>Sales</h1>
      <img src="a.png" />
      <img src="b.png" />
      <svg id="chart" width="1600" height="160">
        <rect x="0" y="0" width="220" height="50" fill="#111111" />
        <text id="dark-on-dark" x="10" y="30" fill="#222222" font-size="14">January 2026</text>
        <text id="overlap-peer" x="20" y="30" fill="#ffffff" font-size="14">February 2026</text>
        <text id="faded-fill" x="260" y="30" fill="#000000" fill-opacity="0.1" font-size="14">Faded</text>
        <g style="opacity:0.1">
          <text id="faded-group" x="340" y="30" fill="#000000" font-size="14">GroupFaded</text>
        </g>
        <text id="rotated" x="260" y="100" fill="#111111" font-size="14" transform="rotate(-60 260 100)">Rotated Axis</text>
      </svg>
      <svg id="dangling" aria-labelledby="does-not-exist" width="60" height="40">
        <rect width="60" height="40" fill="#333333" />
      </svg>
      <table>
        <caption>Quarterly revenue</caption>
        <thead><tr><th scope="col">Quarter</th><th scope="col">Revenue</th></tr></thead>
        <tbody>
          <tr><td>Q1</td><td style="text-align:left">$1,234.50</td></tr>
          <tr style="display:none"><td>Q2</td><td style="text-align:left">$9,999.00</td></tr>
        </tbody>
      </table>
      <div style="height:1000px"></div>
      <svg width="240" height="60" role="img" aria-label="Below fold chart">
        <rect x="0" y="0" width="240" height="60" fill="#111111" />
        <text id="below-fold-dark" x="10" y="30" fill="#222222" font-size="14">Below fold</text>
      </svg>
    </main>
  </body>
</html>`;

      const diagnostics = yield* lintRenderedHtml(html, "fixture.html").pipe(
        Effect.provide(browserLayer)
      );

      expect(
        diagnostics.some((item) => item.ruleId === "layout/label-overlap")
      ).toBe(true);
      expect(
        diagnostics.some(
          (item) => item.ruleId === "layout/no-steep-rotated-labels"
        )
      ).toBe(true);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "perception/svg-text-contrast" &&
            item.location.selector === "#dark-on-dark"
        )
      ).toBe(true);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "perception/svg-text-contrast" &&
            item.location.selector === "#faded-fill"
        )
      ).toBe(true);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "perception/svg-text-contrast" &&
            item.location.selector === "#faded-group"
        )
      ).toBe(true);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "perception/svg-text-contrast" &&
            item.location.selector === "#below-fold-dark"
        )
      ).toBe(true);
      expect(
        diagnostics.filter(
          (item) => item.ruleId === "table/numeric-right-align"
        )
      ).toHaveLength(1);
      expect(
        diagnostics.some((item) => item.ruleId === "table/tabular-nums")
      ).toBe(true);
      expect(
        diagnostics.some(
          (item) => item.ruleId === "dashboard/no-horizontal-overflow"
        )
      ).toBe(true);
      expect(
        diagnostics.filter((item) => item.ruleId === "a11y/svg-img-alt").length
      ).toBeGreaterThanOrEqual(2);
      expect(
        diagnostics.filter((item) => item.ruleId === "a11y/image-alt")
      ).toHaveLength(2);
    })
  );

  effectTest(
    "passes adversarial clean figures (below-fold white on dark rect, pointer-events:none, bold 20px large text, stacked y-titles, text halo) and emits cantTell for gradients and blocked resources",
    Effect.gen(function* checkCleanAndOfflineFixtures() {
      const startHits = externalHitCount;

      const html = `<!doctype html>
<html lang="en">
  <head><title>Clean Fixture</title></head>
  <body style="background:#ffffff;color:#111111;margin:0">
    <main>
      <h1>Quarterly revenue</h1>
      <img src="${serverUrl}" alt="Blocked offline image" />
      <button type="button" aria-label="Download">
        <svg width="16" height="16"><rect width="16" height="16" fill="#111111" /></svg>
      </button>
      <div style="background:rgba(0,0,0,0.08)">
        <svg width="460" height="240" role="img" aria-label="Quarterly revenue chart">
          <defs>
            <linearGradient id="bg-grad"><stop offset="0%" stop-color="#000000" /><stop offset="100%" stop-color="#ffffff" /></linearGradient>
          </defs>
          <rect x="0" y="0" width="220" height="60" fill="#111111" pointer-events="none" />
          <text x="10" y="30" fill="#ffffff" font-size="14">White on rect</text>
          <text x="10" y="30" fill="#ffffff" font-size="14">White on rect</text>
          <text x="10" y="30" fill="#ffffff" font-size="14" style="opacity:0">Hidden tooltip</text>
          <text x="240" y="30" fill="#7f7f7f" font-size="20" font-weight="700">Bold large</text>
          <text x="20" y="100" fill="#111111" font-size="14" transform="rotate(-90 20 100)">Panel A</text>
          <text x="20" y="200" fill="#111111" font-size="14" transform="rotate(-90 20 200)">Panel B</text>
          <text x="80" y="110" fill="#111111" font-size="12" transform="rotate(30 80 110)">Alpha</text>
          <text x="140" y="110" fill="#111111" font-size="12" transform="rotate(30 140 110)">Beta</text>
          <rect x="240" y="80" width="160" height="40" fill="url(#bg-grad)" />
          <text id="over-gradient" x="250" y="105" fill="#111111" font-size="14">Gradient label</text>
        </svg>
      </div>
      <table>
        <caption>Quarterly revenue (USD)</caption>
        <thead>
          <tr>
            <th scope="col">Quarter</th>
            <th scope="col">Notes</th>
            <th scope="col" style="text-align:right">Revenue</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Q1</td>
            <td>12,,</td>
            <td align="right" style="font-variant-numeric:tabular-nums">$1,234.50</td>
          </tr>
        </tbody>
      </table>
      <div style="height:1000px"></div>
      <svg width="240" height="60" role="img" aria-label="Below fold white">
        <rect x="0" y="0" width="240" height="60" fill="#111111" />
        <text x="10" y="30" fill="#ffffff" font-size="14">Below fold white</text>
      </svg>
    </main>
  </body>
</html>`;

      const diagnostics = yield* lintRenderedHtml(html, "clean.html").pipe(
        Effect.provide(browserLayer)
      );

      expect(externalHitCount).toBe(startHits);
      expect(
        diagnostics.filter((item) => item.outcome === "failed")
      ).toHaveLength(0);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "perception/svg-text-contrast" &&
            item.outcome === "cantTell" &&
            item.location.selector === "#over-gradient"
        )
      ).toBe(true);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "render/offline-resource-blocked" &&
            item.outcome === "cantTell"
        )
      ).toBe(true);
    })
  );

  effectTest(
    "uses SVG isPointInFill for area/donut holes, honors hidden/translucent underlay groups, catches duplicate colliding text & vertical x-ticks, and flags relative CSS",
    Effect.gen(function* checkGeometryAndRelativeAssets() {
      const html = `<!doctype html>
<html lang="en">
  <head>
    <title>Geometry Fixture</title>
    <link rel="stylesheet" href="./chart.css" />
  </head>
  <body style="background:#ffffff;color:#111111;margin:0">
    <main>
      <h1>Geometry tests</h1>
      <svg width="640" height="240" role="img" aria-label="Area and donut tests">
        <path d="M0,120 L200,120 L300,0 L300,120 Z" fill="#111111" />
        <text id="area-dark-ok" x="10" y="25" fill="#111111" font-size="14">Launch year</text>
        <text id="area-light-fail" x="10" y="55" fill="#eeeeee" font-size="14">Too light</text>
        <path fill-rule="evenodd" fill="#111111" d="M400,20 A50,50 0 1,0 400,120 A50,50 0 1,0 400,20 Z M400,45 A25,25 0 1,1 400,95 A25,25 0 1,1 400,45 Z" />
        <text id="donut-center-ok" x="392" y="74" fill="#111111" font-size="12">42%</text>
        <g visibility="hidden"><rect x="460" y="10" width="120" height="40" fill="#111111" /></g>
        <text id="over-hidden-rect" x="470" y="35" fill="#111111" font-size="14">Visible</text>
        <g opacity="0.1"><rect x="460" y="60" width="120" height="40" fill="#111111" /></g>
        <text id="over-translucent-group" x="470" y="85" fill="#ffffff" font-size="14">LowOp</text>
        <rect x="460" y="110" width="120" height="40" fill="#111111" />
        <text id="stroked-halo" x="470" y="135" fill="#111111" stroke="#ffffff" stroke-width="3" paint-order="stroke" font-size="14">Haloed</text>
        <text id="dup-a" x="10" y="155" fill="#111111" font-size="14">100%</text>
        <text id="dup-b" x="22" y="155" fill="#111111" font-size="14">100%</text>
        <text id="vtick-1" x="80" y="210" fill="#111111" font-size="12" transform="rotate(-90 80 210)">Q1</text>
        <text id="vtick-2" x="120" y="210" fill="#111111" font-size="12" transform="rotate(-90 120 210)">Q2</text>
        <text id="vtick-3" x="160" y="210" fill="#111111" font-size="12" transform="rotate(-90 160 210)">Extraordinary Category</text>
      </svg>
      <svg width="400" height="120" role="img" aria-label="Side-by-side panels">
        <text id="ytitle-left" x="20" y="70" fill="#111111" font-size="14" transform="rotate(-90 20 70)">Revenue</text>
        <text id="ytitle-right" x="220" y="70" fill="#111111" font-size="14" transform="rotate(-90 220 70)">Units</text>
      </svg>
    </main>
  </body>
</html>`;

      const diagnostics = yield* lintRenderedHtml(html, "geom.html").pipe(
        Effect.provide(browserLayer)
      );

      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "perception/svg-text-contrast" &&
            item.location.selector === "#area-dark-ok"
        )
      ).toBe(false);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "perception/svg-text-contrast" &&
            item.outcome === "failed" &&
            item.location.selector === "#area-light-fail"
        )
      ).toBe(true);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "perception/svg-text-contrast" &&
            item.location.selector === "#donut-center-ok"
        )
      ).toBe(false);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "perception/svg-text-contrast" &&
            item.location.selector === "#over-hidden-rect"
        )
      ).toBe(false);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "perception/svg-text-contrast" &&
            item.outcome === "cantTell" &&
            item.location.selector === "#over-translucent-group"
        )
      ).toBe(true);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "perception/svg-text-contrast" &&
            item.outcome === "cantTell" &&
            item.location.selector === "#stroked-halo"
        )
      ).toBe(true);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "layout/label-overlap" &&
            item.message.includes("100%")
        )
      ).toBe(true);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "layout/no-steep-rotated-labels" &&
            item.outcome === "cantTell" &&
            item.location.selector === "#vtick-3"
        )
      ).toBe(true);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "layout/no-steep-rotated-labels" &&
            item.outcome === "failed" &&
            (item.location.selector === "#ytitle-left" ||
              item.location.selector === "#ytitle-right")
        )
      ).toBe(false);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "render/offline-resource-blocked" &&
            item.outcome === "cantTell"
        )
      ).toBe(true);
    })
  );

  effectTest(
    "ignores defs/clipPath and clipped-away shapes, singular transforms, invisible SVG text, three centered y-titles, and empty-src iframes while flagging transparent-stroke low contrast",
    Effect.gen(function* checkClipDefsAndSingularMatrices() {
      const html = `<!doctype html>
<html lang="en">
  <head><title>Clip and Edge Cases</title></head>
  <body style="background:#ffffff;color:#111111;margin:0">
    <main>
      <h1>Clip and transform edge cases</h1>
      <iframe src="__xvx__.html" title="Self-ref frame"></iframe>
      <svg width="640" height="240" role="img" aria-label="Clip and transform fixture">
        <defs>
          <clipPath id="clip-all"><rect width="640" height="240" /></clipPath>
          <clipPath id="clip-left"><rect x="0" y="0" width="80" height="80" /></clipPath>
          <clipPath id="clip-shifted" transform="translate(220 0)"><rect x="0" y="0" width="80" height="80" /></clipPath>
          <rect id="reused-bg" width="100" height="40" fill="#111111" />
          <text id="defs-text" x="10" y="20" fill="#cccccc" font-size="14">Defs text</text>
        </defs>
        <rect x="0" y="0" width="220" height="80" fill="#111111" clip-path="url(#clip-left)" />
        <rect x="0" y="0" width="200" height="60" fill="#111111" transform="scale(0)" />
        <rect x="420" y="10" width="140" height="40" fill="rgba(17, 17, 17, 0)" />
        <rect x="420" y="60" width="140" height="40" fill="#111111" clip-path="url(#clip-shifted)" />
        <text id="scale0-text" x="10" y="20" fill="#cccccc" font-size="14" transform="scale(0)">Zero scale</text>
        <text id="dark-after-clip" x="110" y="40" fill="#111111" font-size="14">Outside clip ok</text>
        <text id="white-after-clip" x="110" y="65" fill="#ffffff" font-size="14">Outside clip fail</text>
        <text id="invisible-fill" x="110" y="40" fill="transparent" font-size="14">Ghost A</text>
        <text id="red-zero-alpha" x="110" y="40" fill="#ff000000" font-size="14">Ghost Red</text>
        <text id="zero-fill-op" x="110" y="40" fill="#000000" fill-opacity="0" font-size="14">Ghost B</text>
        <text id="fake-halo" x="260" y="40" fill="#cccccc" stroke="rgba(255, 255, 255, 0)" stroke-width="3" font-size="14">Low contrast</text>
        <text id="over-zero-alpha-rect" x="430" y="35" fill="#111111" font-size="14">Over clear rect</text>
        <text id="over-shifted-clip" x="430" y="85" fill="#111111" font-size="14">Shifted clip</text>
        <use href="#reused-bg" x="260" y="80" />
        <text id="over-use" x="270" y="105" fill="#ffffff" font-size="14">Over use</text>
        <text id="yt-1" x="20" y="180" text-anchor="middle" fill="#111111" font-size="12" transform="rotate(-90 20 180)">Panel 1</text>
        <text id="yt-2" x="180" y="180" text-anchor="middle" fill="#111111" font-size="12" transform="rotate(-90 180 180)">Panel 2</text>
        <text id="yt-3" x="340" y="180" text-anchor="middle" fill="#111111" font-size="12" transform="rotate(-90 340 180)">Panel 3</text>
      </svg>
    </main>
  </body>
</html>`;

      const diagnostics = yield* lintRenderedHtml(html, "clip.html").pipe(
        Effect.provide(browserLayer)
      );

      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "perception/svg-text-contrast" &&
            (item.location.selector === "#dark-after-clip" ||
              item.location.selector === "#defs-text" ||
              item.location.selector === "#scale0-text" ||
              item.location.selector === "#over-zero-alpha-rect")
        )
      ).toBe(false);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "perception/svg-text-contrast" &&
            item.outcome === "failed" &&
            item.location.selector === "#white-after-clip"
        )
      ).toBe(true);
      expect(
        diagnostics.some(
          (item) =>
            item.location.selector === "#invisible-fill" ||
            item.location.selector === "#red-zero-alpha" ||
            item.location.selector === "#zero-fill-op"
        )
      ).toBe(false);
      expect(
        diagnostics.some((item) => item.ruleId === "layout/label-overlap")
      ).toBe(false);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "perception/svg-text-contrast" &&
            item.outcome === "failed" &&
            item.location.selector === "#fake-halo"
        )
      ).toBe(true);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "perception/svg-text-contrast" &&
            item.outcome === "cantTell" &&
            item.location.selector === "#over-shifted-clip"
        )
      ).toBe(true);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "perception/svg-text-contrast" &&
            item.outcome === "cantTell" &&
            item.location.selector === "#over-use"
        )
      ).toBe(true);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "layout/no-steep-rotated-labels" &&
            item.outcome === "failed"
        )
      ).toBe(false);
      expect(
        diagnostics.some(
          (item) =>
            item.ruleId === "render/offline-resource-blocked" &&
            item.outcome === "cantTell"
        )
      ).toBe(true);
    })
  );
});
