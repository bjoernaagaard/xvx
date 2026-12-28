import { Context, Effect, Layer } from "effect";
import { chromium } from "playwright";
import type { Browser } from "playwright";

import { RenderLintError } from "./render-error.ts";

/** Scoped sandboxed headless Chrome service backed by Playwright. */
export class ChromeBrowser extends Context.Service<
  ChromeBrowser,
  { readonly browser: Browser }
>()("xvx/render/ChromeBrowser") {
  static readonly layer = Layer.effect(
    ChromeBrowser,
    Effect.gen(function* acquireBrowser() {
      const browser = yield* Effect.acquireRelease(
        Effect.tryPromise({
          catch: (cause) => new RenderLintError({ cause, stage: "launch" }),
          try: async () =>
            await chromium.launch({
              channel: "chrome",
              chromiumSandbox: true,
            }),
        }),
        (instance) =>
          Effect.promise(async () => {
            await instance.close();
          })
      );

      return { browser };
    })
  );
}
