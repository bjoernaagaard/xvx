import { Effect } from "effect";

import { ChromeBrowser } from "./browser.ts";
import { boundRenderTime, lintRenderedPage } from "./page-audit.ts";
import { checkBlockedResources } from "./render-checks.ts";
import { RenderLintError } from "./render-error.ts";

const SYNTHETIC_BASE_URL = "https://xvx.invalid/__xvx__.html";

/** Renders HTML or SVG in an offline sandboxed Chrome context and runs axe-core, geometry, contrast, typography, and layout checks. */
export const lintRenderedHtml = (html: string, uri: string) =>
  Effect.gen(function* lintRendered() {
    const { browser } = yield* ChromeBrowser;
    const blockedUrls: string[] = [];

    const context = yield* Effect.acquireRelease(
      Effect.tryPromise({
        catch: (cause) => new RenderLintError({ cause, stage: "load" }),
        try: async () => {
          const ctx = await browser.newContext({
            offline: true,
            viewport: { height: 900, width: 1280 },
          });

          let servedDocument = false;

          await ctx.route("**/*", async (route) => {
            const request = route.request();
            const url = request.url();

            if (
              !servedDocument &&
              url === SYNTHETIC_BASE_URL &&
              request.isNavigationRequest() &&
              request.resourceType() === "document"
            ) {
              servedDocument = true;
              await route.fulfill({
                body: html,
                contentType: "text/html; charset=utf-8",
              });

              return;
            }

            blockedUrls.push(url);
            await route.abort();
          });

          return ctx;
        },
      }),
      (ctx) =>
        Effect.promise(async () => {
          await ctx.close();
        })
    );

    const pageDiagnostics = yield* Effect.gen(function* runPageAudit() {
      const page = yield* Effect.tryPromise({
        catch: (cause) => new RenderLintError({ cause, stage: "load" }),
        try: async () => {
          const nextPage = await context.newPage();
          await nextPage.goto(SYNTHETIC_BASE_URL, { waitUntil: "load" });
          await nextPage.evaluate(async () => {
            await document.fonts.ready;
          });

          return nextPage;
        },
      });

      return yield* lintRenderedPage(page, { uri });
    }).pipe(boundRenderTime);

    return [...checkBlockedResources(blockedUrls, uri), ...pageDiagnostics];
  });
