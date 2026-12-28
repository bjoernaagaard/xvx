# `@xvx/render` agent guide

Layer 1 rendered HTML/SVG figure linter. May import `@xvx/core` only (never `@xvx/spec` or `@xvx/cli`). This is the only package whose `tsconfig.json` includes `"DOM"`.

## Ownership

- `src/browser.ts`: `ChromeBrowser` `Context.Service` launching sandboxed headless Chrome (`channel: "chrome"`, `chromiumSandbox: true`) with `Effect.acquireRelease` teardown.
- `src/inspect-dom.ts`: focused Playwright `page.evaluate` extractors using `checkVisibility` and native `axe.utils.getSelector`.
- `src/svg-underlay.ts`: SVG geometry hit-testing (`SVGGeometryElement.isPointInFill`), clip-path resolution, and underlay paint classification.
- `src/render-checks.ts`: label overlap (`rbush` + 4-corner SAT), SVG text contrast/rotation, numeric table alignment/tabular-nums, viewport overflow, and offline-resource checks.
- `src/lint-rendered.ts`: creates an `offline: true`, route-aborted, 15s time-bounded Playwright context, configures `axe-core` `svg-img-alt` natively via `axeSource`, and evaluates only genuine non-`axe-core` figure rules.

## Rules

- Never pass `--no-sandbox` to Chrome, and never remove `offline: true` or `context.route("**/*", ...)` abort isolation.
- Never reimplement checks already owned by `axe-core` (`svg-img-alt`, `td-has-header`, `th-has-data-cells`, HTML `color-contrast`, etc.).
- Add both failing and clean adversarial fixtures in `src/lint-rendered.test.ts` for every new check.
