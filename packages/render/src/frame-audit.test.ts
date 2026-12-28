import { afterAll, beforeAll, describe, expect } from "bun:test";

import type { Diagnostic } from "@xvx/core";
import { effectTest } from "@xvx/core/testing";
import axe from "axe-core";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { chromium } from "playwright";
import type { Browser, Frame, Page } from "playwright";

import { lintRenderedPage } from "./page-audit.ts";

const UNINSPECTABLE = "render/uninspectable-figure";
const CONTRAST = "perception/svg-text-contrast";
const IMAGE_ALT = "a11y/image-alt";
const FRAME_TESTED = "a11y/frame-tested";
const URI = "frame.html";
const PAGE_URL = "https://fixture.invalid/";
const OTHER_ORIGIN = "https://other.invalid/figure";

const STRICT_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'";

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true });
}, 30_000);

afterAll(async () => {
  await browser.close();
});

const wrap = (body: string) =>
  `<!doctype html><html lang="en"><head><title>Fixture</title></head><body style="background:#ffffff;margin:0">${body}</body></html>`;

const iframe = (name: string, body: string, attributes = "") =>
  `<iframe name="${name}" id="${name}" title="${name}" width="600" height="400" ${attributes} srcdoc="${Bun.escapeHTML(wrap(body))}"></iframe>`;

const defects = (prefix: string) => `
  <img id="${prefix}-img" width="20" height="20" src="data:image/png;base64,AA==" />
  <svg role="img" aria-label="Chart" width="300" height="40"><text id="${prefix}-pale" x="10" y="20" fill="#eeeeee" font-size="14">Pale</text></svg>
  <canvas id="${prefix}-canvas" width="200" height="100"></canvas>`;

const CLEAN = `<section id="clean"><svg role="img" aria-label="Clean" width="200" height="40"><text x="10" y="20" fill="#111111" font-size="14">Clean</text></svg></section>`;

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

const getFrame = (page: Page, name: string) =>
  Effect.sync(() => {
    const frame = page.frame({ name });

    if (frame === null) {
      throw new TypeError(`Missing fixture frame: ${name}`);
    }

    return frame;
  });

const audit = (target: Frame | Page, rootSelector?: string) =>
  lintRenderedPage(
    target,
    rootSelector === undefined ? { uri: URI } : { rootSelector, uri: URI }
  );

const summarize = (diagnostics: readonly Diagnostic[]) =>
  diagnostics
    .map(
      ({ location, outcome, ruleId }) =>
        `${ruleId} ${outcome} ${location.selector}`
    )
    .toSorted();

const defectsOf = (prefix: string) => [
  `${IMAGE_ALT} failed #${prefix}-img`,
  `${CONTRAST} failed #${prefix}-pale`,
  `${UNINSPECTABLE} cantTell #${prefix}-canvas`,
];

describe("lintRenderedPage frame scope", () => {
  effectTest(
    "audits one same-origin frame and ignores its parent and siblings",
    Effect.gen(function* checkSiblings() {
      const page = yield* openPage(
        `${defects("parent")}${iframe("bad", `${defects("in")}${CLEAN}`)}${iframe("good", CLEAN)}`
      );

      const bad = yield* getFrame(page, "bad");
      const good = yield* getFrame(page, "good");

      expect(summarize(yield* audit(bad))).toEqual(defectsOf("in"));
      expect(yield* audit(bad, "#clean")).toEqual([]);
      expect(yield* audit(good)).toEqual([]);
      expect(summarize(yield* audit(page.mainFrame()))).toEqual([
        `${FRAME_TESTED} cantTell #bad`,
        `${FRAME_TESTED} cantTell #good`,
        ...defectsOf("parent"),
      ]);
    })
  );

  effectTest(
    "matches a Page audit when the main frame has no child frames",
    Effect.gen(function* checkMainFrame() {
      const page = yield* openPage(`${defects("in")}${CLEAN}`);

      yield* Effect.promise(async () => {
        await page.evaluate(() => {
          document.title = "";
        });
      });

      const fromPage = yield* audit(page);

      expect(summarize(fromPage)).toContain("a11y/document-title failed html");
      expect(yield* audit(page.mainFrame())).toEqual(fromPage);
    })
  );

  effectTest(
    "audits nested frames on their own and reports unentered ones as cantTell",
    Effect.gen(function* checkNested() {
      const page = yield* openPage(
        iframe(
          "outer",
          `${CLEAN}${iframe("inner", defects("in"), 'style="width:90%"')}`
        )
      );

      const outer = yield* getFrame(page, "outer");
      const inner = yield* getFrame(page, "inner");

      expect(summarize(yield* audit(outer))).toEqual([
        `${FRAME_TESTED} cantTell #inner`,
      ]);
      expect(yield* audit(outer, "#clean")).toEqual([]);
      expect(summarize(yield* audit(inner))).toEqual(defectsOf("in"));
    })
  );

  effectTest(
    "audits a cross-origin strict-CSP frame without opening pages or changing its document",
    Effect.gen(function* checkCrossOrigin() {
      const page = yield* openPage("");

      yield* Effect.promise(async () => {
        await page.route("**/*", async (route) => {
          const isFigure = route.request().url() === OTHER_ORIGIN;

          await route.fulfill({
            body: isFigure
              ? wrap(`${defects("in")}${CLEAN}`)
              : wrap(
                  `<iframe name="cross" title="Cross" width="600" height="400" src="${OTHER_ORIGIN}"></iframe>`
                ),
            contentType: "text/html",
            headers: isFigure ? { "content-security-policy": STRICT_CSP } : {},
          });
        });
        await page.goto(PAGE_URL);
      });

      const frame = yield* getFrame(page, "cross");
      let openedPages = 0;

      page.context().on("page", () => {
        openedPages += 1;
      });

      const readState = Effect.promise(
        async () =>
          await frame.evaluate(() => ({
            hasAxe: "axe" in window,
            html: document.documentElement.outerHTML,
          }))
      );

      const before = yield* readState;

      expect(summarize(yield* audit(frame))).toEqual(defectsOf("in"));
      expect(yield* audit(frame, "#clean")).toEqual([]);
      expect(before.hasAxe).toBe(false);
      expect(yield* readState).toEqual(before);
      expect(openedPages).toBe(0);
      expect(frame.url()).toBe(OTHER_ORIGIN);
    })
  );

  effectTest(
    "reports canvas, path-outlined, and SVG data-URI figures as cantTell",
    Effect.gen(function* checkUninspectable() {
      const page = yield* openPage(
        iframe(
          "figures",
          `<canvas id="canvas" width="200" height="50"></canvas>
          <svg id="outlined" role="img" aria-label="Outlined" width="200" height="100"><path d="M10,10 L190,10 L190,90 Z" /></svg>
          <img id="data-svg" alt="Chart" width="200" height="50" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E" />`
        )
      );

      const frame = yield* getFrame(page, "figures");

      expect(summarize(yield* audit(frame))).toEqual([
        `${UNINSPECTABLE} cantTell #canvas`,
        `${UNINSPECTABLE} cantTell #data-svg`,
        `${UNINSPECTABLE} cantTell #outlined`,
      ]);
    })
  );
});

const COUNT_MESSAGE_LISTENERS = `
  window.messageListeners = 0;
  for (const [name, step] of [["addEventListener", 1], ["removeEventListener", -1]]) {
    const native = window[name];
    window[name] = (type, ...rest) => {
      window.messageListeners += type === "message" ? step : 0;
      native.call(window, type, ...rest);
    };
  }`;

describe("lintRenderedPage frame window.axe", () => {
  effectTest(
    "restores a preloaded axe-core after passing and failing audits and leaks no listeners",
    Effect.gen(function* checkPreloaded() {
      const page = yield* openPage(iframe("figure", defects("in")));
      const frame = yield* getFrame(page, "figure");

      const countListeners = Effect.promise(
        async () => await frame.evaluate("window.messageListeners")
      );

      yield* Effect.promise(
        async () => await frame.evaluate(COUNT_MESSAGE_LISTENERS)
      );
      yield* audit(frame);
      expect(yield* countListeners).toBe(0);

      yield* Effect.promise(async () => {
        await frame.evaluate(axe.source);
        await frame.evaluate("window.callerAxe = window.axe");
      });
      expect(yield* countListeners).toBe(1);

      const readAxe = Effect.promise(
        async () =>
          await frame.evaluate(
            "window.axe === window.callerAxe && !('axe' in window.parent)"
          )
      );

      expect(summarize(yield* audit(frame))).toEqual(defectsOf("in"));
      expect(yield* readAxe).toBe(true);
      expect(yield* countListeners).toBe(1);

      yield* Effect.promise(
        async () =>
          await frame.evaluate("Element.prototype.checkVisibility = null")
      );

      const failure = yield* audit(frame).pipe(Effect.flip);

      expect(failure.stage).toBe("inspect");
      expect(yield* readAxe).toBe(true);
    })
  );

  effectTest(
    "rejects a locked axe-core in the frame but not one in its parent",
    Effect.gen(function* checkLocked() {
      const page = yield* openPage(
        `${iframe("locked", CLEAN)}${iframe("free", CLEAN)}`
      );

      const locked = yield* getFrame(page, "locked");
      const free = yield* getFrame(page, "free");
      const lock = `Object.defineProperty(window, "axe", { value: { marker: "caller" } }).axe.marker`;

      yield* Effect.promise(async () => {
        await page.evaluate(lock);
        await locked.evaluate(lock);
      });

      const failure = yield* audit(locked).pipe(Effect.flip);

      expect(failure).toMatchObject({ _tag: "RenderLintError", stage: "axe" });
      expect(failure.cause).toContain("locked");
      expect(
        yield* Effect.promise(
          async () => await locked.evaluate("window.axe.marker")
        )
      ).toBe("caller");
      expect(yield* audit(free)).toEqual([]);
    })
  );
});

describe("lintRenderedPage frame failures", () => {
  effectTest(
    "fails cleanly for bad selectors, including ones that match only the parent",
    Effect.gen(function* checkSelectors() {
      const page = yield* openPage(
        `<div id="parent-only"></div>${iframe("figure", CLEAN)}`
      );

      const frame = yield* getFrame(page, "figure");

      for (const [rootSelector, reason] of [
        [" ", "must not be empty"],
        ["#clean[", "not a valid CSS selector"],
        ["#parent-only", "matched no elements"],
      ] as const) {
        const failure = yield* audit(frame, rootSelector).pipe(Effect.flip);

        expect(failure).toMatchObject({
          _tag: "RenderLintError",
          stage: "inspect",
        });
        expect(failure.cause).toContain(reason);
      }
    })
  );

  effectTest(
    "fails cleanly when the frame is detached before or during the audit",
    Effect.gen(function* checkDetached() {
      const page = yield* openPage(
        `${iframe("before", CLEAN)}${iframe("during", `${CLEAN}<script>Element.prototype.checkVisibility = () => { parent.document.querySelector("#during").remove(); return true; };</script>`)}`
      );

      const before = yield* getFrame(page, "before");
      const during = yield* getFrame(page, "during");

      yield* Effect.promise(async () => {
        await page.evaluate(() => {
          document.querySelector("#before")?.remove();
        });
      });

      for (const frame of [before, during]) {
        const failure = yield* audit(frame).pipe(Effect.flip);

        expect(frame.isDetached()).toBe(true);
        expect(failure._tag).toBe("RenderLintError");
        expect(String(failure.cause)).toContain("detached");
      }

      expect(page.isClosed()).toBe(false);
    })
  );

  effectTest(
    "fails at once for frames that are not displayed or cannot run scripts",
    Effect.gen(function* checkObstacles() {
      const page = yield* openPage(
        `${iframe("hidden", defects("in"), 'style="display:none"')}${iframe("sandboxed", defects("in"), "sandbox")}`
      );

      for (const [name, reason] of [
        ["hidden", "no rendered size"],
        ["sandboxed", "allow-scripts"],
      ] as const) {
        const frame = yield* getFrame(page, name);
        const failure = yield* audit(frame).pipe(Effect.flip);

        expect(failure.stage).toBe("axe");
        expect(failure.cause).toContain(reason);
      }
    })
  );

  effectTest(
    "fails with a timeout when the frame never yields",
    Effect.gen(function* checkHung() {
      const page = yield* openPage(iframe("hung", CLEAN));
      const frame = yield* getFrame(page, "hung");

      yield* Effect.promise(async () => {
        await frame.evaluate(() => {
          setTimeout(() => {
            for (;;) {
              document.title = "busy";
            }
          }, 0);
        });
      });

      const running = yield* audit(frame).pipe(
        Effect.flip,
        Effect.forkChild({ startImmediately: true })
      );

      yield* TestClock.adjust("15 seconds");
      expect((yield* Fiber.join(running)).stage).toBe("timeout");
    })
  );
});
