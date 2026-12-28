import { AxeBuilder } from "@axe-core/playwright";
import type { Diagnostic } from "@xvx/core";
import axe from "axe-core";
import type { AxeResults, NodeResult } from "axe-core";
import { Duration, Effect } from "effect";
import type { Page } from "playwright";

import { resolveAuditRoots } from "./audit-roots.ts";
import { checkUninspectableFigures } from "./figure-checks.ts";
import { inspectRenderedDom } from "./inspect-dom.ts";
import {
  checkNumericTableCells,
  checkOverflow,
  checkOverlaps,
  checkSvgText,
} from "./render-checks.ts";
import { RenderLintError } from "./render-error.ts";

const SVG_TEXT_TAG = /^<text[\s>]/iu;
const RENDER_TIMEOUT = Duration.seconds(15);

// Upstream: axe-core adds a window "message" listener on every injection and never removes it; both run modes used here exchange no frame messages, so replacing the messenger closes that listener at once.
const AXE_SOURCE = `${axe.source}\n;window.axe.configure({ rules: [{ id: "svg-img-alt", selector: "svg:not([aria-hidden=true]):not([role=presentation]):not([role=none]):not(button svg):not(a svg):not([role=img] svg):not([role=graphics-document] svg)" }] });\n;window.axe.frameMessenger({ open: () => undefined, post: () => false });`;

export interface LintRenderedPageOptions {
  /** CSS selector for the audited container(s); omit it to audit the whole document. */
  readonly rootSelector?: string;
  readonly uri: string;
}

/** Fails with a `timeout` stage `RenderLintError` when rendered inspection exceeds 15 seconds. */
export const boundRenderTime = Effect.timeoutOrElse({
  duration: RENDER_TIMEOUT,
  orElse: () =>
    Effect.fail(
      new RenderLintError({
        cause: "Rendered inspection exceeded timeout",
        stage: "timeout",
      })
    ),
});

const runAxe = async (page: Page, rootSelector?: string) => {
  // Upstream: AxeBuilder merges frame results in an extra context.newPage(), which Playwright rejects for browser.newPage() contexts; legacy mode avoids it and only loses coverage on pages with cross-origin frames.
  const builder = new AxeBuilder({ axeSource: AXE_SOURCE, page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .setLegacyMode(page.frames().length === 1);

  return await (
    rootSelector === undefined ? builder : builder.include(rootSelector)
  ).analyze();
};

const detachCallerAxe = () => {
  const descriptor = Object.getOwnPropertyDescriptor(window, "axe");

  const value: unknown =
    descriptor?.configurable === false ? window.axe : undefined;

  const deleted = Reflect.deleteProperty(window, "axe");
  let isLocked = false;

  if (!deleted) {
    const probe = {};
    isLocked = !Reflect.set(window, "axe", probe) || window.axe !== probe;

    if (!isLocked) {
      Reflect.set(window, "axe", undefined);
    }
  }

  return { descriptor, isLocked, value };
};

const restoreCallerAxe = ({
  descriptor,
  value,
}: ReturnType<typeof detachCallerAxe>) => {
  Reflect.deleteProperty(window, "axe");

  if (descriptor?.configurable === true) {
    Object.defineProperty(window, "axe", descriptor);
  } else if (descriptor !== undefined) {
    Reflect.set(window, "axe", value);
  }
};

const auditPage = (page: Page, rootSelector?: string) =>
  Effect.suspend(() => {
    let stage: RenderLintError["stage"] = "inspect";

    return Effect.tryPromise({
      catch: (cause) =>
        cause instanceof RenderLintError
          ? cause
          : new RenderLintError({ cause, stage }),
      try: async () => {
        const roots = await resolveAuditRoots(page, rootSelector);
        await roots.dispose();

        stage = "axe";
        const callerAxe = await page.evaluateHandle(detachCallerAxe);

        try {
          if (await callerAxe.evaluate(({ isLocked }) => isLocked)) {
            throw new RenderLintError({
              cause:
                "window.axe is locked by the page and cannot be replaced for the audit",
              stage: "axe",
            });
          }

          const axeResults = await runAxe(page, rootSelector);
          stage = "inspect";
          const extracted = await inspectRenderedDom(page, rootSelector);

          return { axeResults, extracted };
        } finally {
          await page.evaluate(restoreCallerAxe, callerAxe);
          await callerAxe.dispose();
        }
      },
    });
  });

const formatAxeTarget = (target: NodeResult["target"]) =>
  target.length === 0
    ? "document"
    : target.map((segment) => [segment].flat().join(" >>> ")).join(" ");

const toAxeDiagnostics = (axeResults: AxeResults, uri: string) => {
  const axeViolations: readonly Diagnostic[] = axeResults.violations.flatMap(
    (violation) => {
      const nodes =
        violation.nodes.length > 0 ? violation.nodes : [{ target: [] }];

      return nodes.map(
        (node) =>
          ({
            citation: "W3C WCAG 2.2 / Chartability",
            fix: violation.help,
            location: {
              selector: formatAxeTarget(node.target),
              uri,
            },
            message: violation.description,
            outcome: "failed",
            ruleId: `a11y/${violation.id}`,
            severity:
              violation.impact === "critical" || violation.impact === "serious"
                ? "error"
                : "warning",
            why: `Accessibility audit failed (${violation.helpUrl}).`,
          }) satisfies Diagnostic
      );
    }
  );

  const axeIncomplete: readonly Diagnostic[] = axeResults.incomplete.flatMap(
    (item) =>
      item.nodes
        .filter(
          (node) =>
            !(
              item.id === "color-contrast" &&
              node.target.length <= 1 &&
              SVG_TEXT_TAG.test(node.html.trim())
            )
        )
        .map(
          (node) =>
            ({
              citation: "W3C WCAG 2.2 / Chartability",
              fix: item.help,
              location: {
                selector: formatAxeTarget(node.target),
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

  return [...axeViolations, ...axeIncomplete];
};

/**
 * Audits the current state of a caller-owned Playwright page with axe-core plus the XVX geometry, contrast, typography, table, and layout checks.
 *
 * The page is never navigated, resized, re-routed, or closed, and any `window.axe` already on its main frame is restored afterwards; a locked one that cannot be replaced fails with `RenderLintError`. Settle fonts, data, and animations first, and do not audit one page concurrently.
 *
 * With `rootSelector`, only content inside the matching elements is reported; ancestors are still read to resolve text backgrounds. The selector matches light DOM elements only; open shadow roots inside them are audited, closed ones cannot be. An empty, invalid, or unmatched selector fails with `RenderLintError`.
 *
 * Blank pages and pages with a strict CSP are supported. axe-core runs in legacy mode on pages without child frames. Pages with frames need axe-core's cross-frame mode, which briefly opens a blank page in the same context, so they must come from `browser.newContext()` rather than `browser.newPage()`.
 */
export const lintRenderedPage = (
  page: Page,
  { rootSelector, uri }: LintRenderedPageOptions
) =>
  auditPage(page, rootSelector).pipe(
    boundRenderTime,
    Effect.map(
      ({ axeResults, extracted }) =>
        [
          ...toAxeDiagnostics(axeResults, uri),
          ...checkOverlaps(extracted.boxes, uri),
          ...checkSvgText(extracted.svgTexts, uri),
          ...checkNumericTableCells(extracted.tableCells, uri),
          ...extracted.overflow.flatMap((metrics) =>
            checkOverflow(metrics, uri)
          ),
          ...checkUninspectableFigures(extracted.uninspectableFigures, uri),
        ] satisfies readonly Diagnostic[]
    )
  ) satisfies Effect.Effect<readonly Diagnostic[], RenderLintError>;
