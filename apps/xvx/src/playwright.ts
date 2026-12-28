import { filterDiagnosticsByProfile } from "@xvx/core";
import type { Diagnostic } from "@xvx/core";
import { lintRenderedPage } from "@xvx/render";
import { Effect, Predicate } from "effect";
import type { Frame, Page } from "playwright";

/** Options for auditing one figure container on a caller-owned page or frame. */
export interface CheckFigureOptions {
  /** Rule profile that selects the reported diagnostics; defaults to `"default"`. */
  readonly profile?:
    | "accessibility"
    | "analytical"
    | "default"
    | "publication"
    | "strict";
  /** Location reported on every diagnostic; defaults to the `url()` of the page or frame. */
  readonly uri?: string;
}

/** Options for auditing a caller-owned page or frame. */
export interface CheckPageOptions extends CheckFigureOptions {
  /** CSS selector for the audited container(s); omit it to audit the whole document. */
  readonly rootSelector?: string;
}

const runAudit = async (
  target: Page | Frame,
  {
    profile = "default",
    uri = target.url() || "about:blank",
    ...scope
  }: CheckPageOptions
) =>
  await Effect.runPromise(
    lintRenderedPage(target, { ...scope, uri }).pipe(
      Effect.map((diagnostics) =>
        filterDiagnosticsByProfile(diagnostics, profile)
      )
    )
  );

/**
 * Audits the current state of a Playwright `Page` or `Frame` and resolves to its diagnostics, including blocking ones: assert on the result, because lint failures never reject.
 *
 * Rejects with a `RenderLintError` only when the audit cannot run: an empty, invalid, or unmatched `rootSelector`, a closed page, a frame that is detached, has no rendered size, or cannot run scripts, a locked `window.axe`, or an audit longer than 15 seconds.
 *
 * Pass a `Frame`, not a `FrameLocator`, to audit a figure inside an iframe, including a cross-origin one. Only that frame's document is audited, and selectors are relative to it. Frames nested in it that are exposed to axe-core are reported as `cantTell` `a11y/frame-tested` notices; audit each one separately. Nested frames with `aria-hidden="true"` are skipped without a notice.
 *
 * The caller owns the browser sandbox, network isolation, navigation, and page lifecycle. Settle fonts, data, and animations first, and do not audit one page or frame concurrently.
 */
export const checkPage = async (
  target: Page | Frame,
  options: CheckPageOptions = {}
) => (await runAudit(target, options)) satisfies readonly Diagnostic[];

/**
 * Audits only the elements matching the CSS selector `rootSelector` in a Playwright `Page` or `Frame`. For a `Frame`, the selector is resolved inside that frame.
 *
 * Resolves and rejects exactly like `checkPage`.
 */
export const checkFigure = async (
  target: Page | Frame,
  rootSelector: string,
  options: CheckFigureOptions = {}
) =>
  (await runAudit(target, {
    ...options,
    rootSelector: Predicate.isString(rootSelector) ? rootSelector : "",
  })) satisfies readonly Diagnostic[];
