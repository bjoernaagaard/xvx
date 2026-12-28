import { filterDiagnosticsByProfile } from "@xvx/core";
import type { Diagnostic } from "@xvx/core";
import { lintRenderedPage } from "@xvx/render";
import { Effect, Predicate } from "effect";
import type { Page } from "playwright";

/** Options for auditing one figure container on a caller-owned page. */
export interface CheckFigureOptions {
  /** Rule profile that selects the reported diagnostics; defaults to `"default"`. */
  readonly profile?:
    | "accessibility"
    | "analytical"
    | "default"
    | "publication"
    | "strict";
  /** Location reported on every diagnostic; defaults to `page.url()`. */
  readonly uri?: string;
}

/** Options for auditing a caller-owned page. */
export interface CheckPageOptions extends CheckFigureOptions {
  /** CSS selector for the audited container(s); omit it to audit the whole document. */
  readonly rootSelector?: string;
}

const runAudit = async (
  page: Page,
  {
    profile = "default",
    uri = page.url() || "about:blank",
    ...scope
  }: CheckPageOptions
) =>
  await Effect.runPromise(
    lintRenderedPage(page, { ...scope, uri }).pipe(
      Effect.map((diagnostics) =>
        filterDiagnosticsByProfile(diagnostics, profile)
      )
    )
  );

/**
 * Audits the current state of a Playwright page and resolves to its diagnostics, including blocking ones: assert on the result, because lint failures never reject.
 *
 * Rejects with a `RenderLintError` only when the audit cannot run: an empty, invalid, or unmatched `rootSelector`, a closed page, or an audit longer than 15 seconds.
 *
 * The caller owns the browser sandbox, network isolation, navigation, and page lifecycle. Settle fonts, data, and animations first, and do not audit one page concurrently.
 */
export const checkPage = async (page: Page, options: CheckPageOptions = {}) =>
  (await runAudit(page, options)) satisfies readonly Diagnostic[];

/**
 * Audits only the elements matching the CSS selector `rootSelector` on a Playwright page.
 *
 * Resolves and rejects exactly like `checkPage`.
 */
export const checkFigure = async (
  page: Page,
  rootSelector: string,
  options: CheckFigureOptions = {}
) =>
  (await runAudit(page, {
    ...options,
    rootSelector: Predicate.isString(rootSelector) ? rootSelector : "",
  })) satisfies readonly Diagnostic[];
