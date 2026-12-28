import { AxeBuilder } from "@axe-core/playwright";
import type { Diagnostic } from "@xvx/core";
import axe from "axe-core";
import { Duration, Effect } from "effect";

import { ChromeBrowser } from "./browser.ts";
import { inspectRenderedDom } from "./inspect-dom.ts";
import {
  checkBlockedResources,
  checkNumericTableCells,
  checkOverflow,
  checkOverlaps,
  checkSvgText,
} from "./render-checks.ts";
import { RenderLintError } from "./render-error.ts";

const SVG_TEXT_TAG = /^<text[\s>]/iu;
const RENDER_TIMEOUT = Duration.seconds(15);
const SYNTHETIC_BASE_URL = "https://xvx.invalid/__xvx__.html";

const AXE_SOURCE = `${axe.source}\n;axe.configure({ rules: [{ id: "svg-img-alt", selector: "svg:not([aria-hidden=true]):not([role=presentation]):not([role=none]):not(button svg):not(a svg):not([role=img] svg):not([role=graphics-document] svg)" }] });`;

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

    const inspected = yield* Effect.gen(function* runPageAudit() {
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

      const axeResults = yield* Effect.tryPromise({
        catch: (cause) => new RenderLintError({ cause, stage: "axe" }),
        try: async () =>
          await new AxeBuilder({ axeSource: AXE_SOURCE, page })
            .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
            .analyze(),
      });

      const extracted = yield* Effect.tryPromise({
        catch: (cause) => new RenderLintError({ cause, stage: "inspect" }),
        try: async () => await inspectRenderedDom(page),
      });

      return { axeResults, extracted };
    }).pipe(
      Effect.timeoutOrElse({
        duration: RENDER_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new RenderLintError({
              cause: "Rendered inspection exceeded timeout",
              stage: "timeout",
            })
          ),
      })
    );

    const axeViolations: readonly Diagnostic[] =
      inspected.axeResults.violations.flatMap((violation) => {
        const nodes =
          violation.nodes.length > 0 ? violation.nodes : [{ target: [] }];

        return nodes.map(
          (node) =>
            ({
              citation: "W3C WCAG 2.2 / Chartability",
              fix: violation.help,
              location: {
                selector:
                  node.target.length > 0 ? node.target.join(" ") : "document",
                uri,
              },
              message: violation.description,
              outcome: "failed",
              ruleId: `a11y/${violation.id}`,
              severity:
                violation.impact === "critical" ||
                violation.impact === "serious"
                  ? "error"
                  : "warning",
              why: `Accessibility audit failed (${violation.helpUrl}).`,
            }) satisfies Diagnostic
        );
      });

    const axeIncomplete: readonly Diagnostic[] =
      inspected.axeResults.incomplete.flatMap((item) =>
        item.nodes
          .filter(
            (node) =>
              !(
                item.id === "color-contrast" &&
                SVG_TEXT_TAG.test(node.html.trim())
              )
          )
          .map(
            (node) =>
              ({
                citation: "W3C WCAG 2.2 / Chartability",
                fix: item.help,
                location: {
                  selector:
                    node.target.length > 0 ? node.target.join(" ") : "document",
                  uri,
                },
                message: item.description,
                outcome: "cantTell",
                ruleId: `a11y/${item.id}`,
                severity: "note",
                why: `Accessibility audit requires manual review (${item.helpUrl}).`,
              }) satisfies Diagnostic
          )
      );

    return [
      ...checkBlockedResources(blockedUrls, uri),
      ...axeViolations,
      ...axeIncomplete,
      ...checkOverlaps(inspected.extracted.boxes, uri),
      ...checkSvgText(inspected.extracted.svgTexts, uri),
      ...checkNumericTableCells(inspected.extracted.tableCells, uri),
      ...checkOverflow(inspected.extracted.overflow, uri),
    ];
  });
