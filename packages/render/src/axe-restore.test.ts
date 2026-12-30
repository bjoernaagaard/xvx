import { afterAll, beforeAll, describe, expect } from "bun:test";

import { effectTest } from "@xvx/core/testing";
import axe from "axe-core";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { chromium } from "playwright";
import type { Browser, Frame, Page } from "playwright";

import { lintRenderedPage } from "./page-audit.ts";

const URI = "frame.html";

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

const COUNT_MESSAGE_LISTENERS = `
  window.messageListeners = 0;
  for (const [name, step] of [["addEventListener", 1], ["removeEventListener", -1]]) {
    const native = window[name];
    window[name] = (type, ...rest) => {
      window.messageListeners += type === "message" ? step : 0;
      native.call(window, type, ...rest);
    };
  }`;

describe("lintRenderedPage caller window.axe", () => {
  effectTest(
    "restores a preloaded axe-core after passing and failing audits and leaks no listeners",
    Effect.gen(function* checkPreloaded() {
      const page = yield* openPage(iframe("figure", CLEAN));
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

      expect(yield* audit(frame)).toEqual([]);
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

  effectTest(
    "restores window.axe when a stalled audit times out and leaves it alone once the page resumes",
    Effect.gen(function* checkStalled() {
      const openStalled = Effect.gen(function* openStalledPage() {
        const page = yield* openPage(iframe("figure", CLEAN));

        yield* Effect.promise(async () => {
          await page.clock.install({ time: 0 });
          await page.clock.pauseAt(1000);
        });

        return page;
      });

      const framePage = yield* openStalled;
      const plainPage = yield* openStalled;

      yield* Effect.promise(async () => {
        await plainPage.evaluate(() => {
          document.querySelector("iframe")?.remove();
        });
      });

      for (const [page, frame, target] of [
        [
          framePage,
          yield* getFrame(framePage, "figure"),
          yield* getFrame(framePage, "figure"),
        ],
        [plainPage, plainPage.mainFrame(), plainPage],
      ] as const) {
        const read = (expression: string) =>
          Effect.promise(async () => await frame.evaluate(expression));

        const waitFor = (expression: string) =>
          read(expression).pipe(
            Effect.repeat({ until: (value) => value === true })
          );

        yield* read(
          `window.calls = 0; window.axe = { setup() { calls += 1; }, teardown() { calls += 1; } }; window.callerAxe = window.axe; 0`
        );

        const running = yield* audit(target).pipe(
          Effect.flip,
          Effect.forkChild({ startImmediately: true })
        );

        yield* waitFor("window.axe?._running === true");
        yield* read("window.auditAxe = window.axe; 0");
        yield* TestClock.adjust("15 seconds");

        expect((yield* Fiber.join(running)).stage).toBe("timeout");
        expect(yield* read("window.axe === window.callerAxe")).toBe(true);

        yield* Effect.promise(async () => {
          await page.clock.resume();
        });
        yield* waitFor("window.auditAxe._running === false");

        expect(
          yield* read("window.axe === window.callerAxe && window.calls === 0")
        ).toBe(true);
      }
    })
  );

  effectTest(
    "stops waiting for a wedged frame and still restores window.axe if it recovers",
    Effect.gen(function* checkWedged() {
      const page = yield* openPage(
        `${iframe("forever", CLEAN)}${iframe("briefly", CLEAN)}`
      );

      const forever = yield* getFrame(page, "forever");
      const briefly = yield* getFrame(page, "briefly");

      const timeOutWhenWedged = (frame: Frame, wedge: string) =>
        Effect.gen(function* runWedgedAudit() {
          const wedged = page.waitForEvent("console");

          yield* Effect.promise(async () => {
            await frame.evaluate(
              `window.axe = { marker: "caller" }; window.callerAxe = window.axe; ${wedge}; 0`
            );
          });

          const running = yield* audit(frame).pipe(
            Effect.flip,
            Effect.forkChild({ startImmediately: true })
          );

          yield* Effect.promise(async () => await wedged);
          yield* TestClock.adjust("15 seconds");
          yield* TestClock.adjust("1 second");

          expect((yield* Fiber.join(running)).stage).toBe("timeout");
        });

      yield* timeOutWhenWedged(
        briefly,
        `const native = Object.getOwnPropertyDescriptor; Object.getOwnPropertyDescriptor = (...args) => { Object.getOwnPropertyDescriptor = native; console.log("wedged"); const end = performance.now() + 1000; while (performance.now() < end) {} return native(...args); }`
      );

      yield* Effect.promise(
        async () => await briefly.evaluate("window.axe === window.callerAxe")
      ).pipe(Effect.repeat({ until: (isRestored) => isRestored === true }));

      yield* timeOutWhenWedged(
        forever,
        `Element.prototype.checkVisibility = () => { console.log("wedged"); for (;;) {} }`
      );
    })
  );

  effectTest(
    "restores child-frame window.axe on page audits (including empty and newPage failures) and emits cantTell for locked child frames",
    Effect.gen(function* checkChildFrames() {
      const childBody = `<button></button><table><thead><tr><th>Revenue</th></tr></thead><tbody><tr><td>1.00</td></tr></tbody></table>`;
      const pageBody = iframe("child", childBody);

      const page = yield* openPage(pageBody);
      const child = yield* getFrame(page, "child");

      yield* Effect.promise(async () => {
        await page.evaluate(
          `window.original = { owner: "caller" }; window.axe = window.original;`
        );
        await child.evaluate(
          `window.original = { owner: "child" }; window.axe = window.original;`
        );
      });

      const pageDiagnostics = yield* audit(page);

      expect(
        pageDiagnostics.some((item) => item.ruleId === "a11y/button-name")
      ).toBe(true);
      expect(
        yield* Effect.promise(
          async () => await page.evaluate("window.axe === window.original")
        )
      ).toBe(true);
      expect(
        yield* Effect.promise(
          async () => await child.evaluate("window.axe === window.original")
        )
      ).toBe(true);

      const emptyPage = yield* openPage(pageBody);
      const emptyChild = yield* getFrame(emptyPage, "child");

      yield* audit(emptyPage);
      expect(
        yield* Effect.promise(
          async () => await emptyChild.evaluate("'axe' in window")
        )
      ).toBe(false);

      const lockedPage = yield* openPage(pageBody);
      const lockedChild = yield* getFrame(lockedPage, "child");

      yield* Effect.promise(async () => {
        await lockedPage.evaluate(
          `window.original = { owner: "caller" }; window.axe = window.original;`
        );
        await lockedChild.evaluate(
          `window.original = { owner: "locked" }; Object.defineProperty(window, "axe", { value: window.original });`
        );
      });

      const lockedDiagnostics = yield* audit(lockedPage);

      expect(
        lockedDiagnostics.some(
          (item) =>
            item.ruleId === "a11y/frame-tested" && item.outcome === "cantTell"
        )
      ).toBe(true);
      expect(
        yield* Effect.promise(
          async () =>
            await lockedPage.evaluate("window.axe === window.original")
        )
      ).toBe(true);
      expect(
        yield* Effect.promise(
          async () =>
            await lockedChild.evaluate("window.axe === window.original")
        )
      ).toBe(true);

      const shortcutPage = yield* Effect.acquireRelease(
        Effect.promise(async () => {
          const next = await browser.newPage();
          await next.setContent(wrap(pageBody));

          return next;
        }),
        (next) =>
          Effect.promise(async () => {
            await next.close();
          })
      );

      const shortcutChild = yield* getFrame(shortcutPage, "child");

      yield* Effect.promise(async () => {
        await shortcutPage.evaluate(
          `window.original = { owner: "caller" }; window.axe = window.original;`
        );
        await shortcutChild.evaluate(
          `window.original = { owner: "child" }; window.axe = window.original;`
        );
      });

      const shortcutError = yield* audit(shortcutPage).pipe(Effect.flip);

      expect(shortcutError._tag).toBe("RenderLintError");
      expect(
        yield* Effect.promise(
          async () =>
            await shortcutPage.evaluate("window.axe === window.original")
        )
      ).toBe(true);
      expect(
        yield* Effect.promise(
          async () =>
            await shortcutChild.evaluate("window.axe === window.original")
        )
      ).toBe(true);
    })
  );
});
