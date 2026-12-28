# `@xvx/render` agent guide

Layer 1 rendered HTML/SVG figure linter. May import `@xvx/core` only (never `@xvx/spec` or `xvx-lint`). This is the only package whose `tsconfig.json` includes `"DOM"`.

## Ownership

- `src/audit-roots.ts`: resolves audit root elements from an optional CSS `rootSelector`, failing with `RenderLintError` on empty, invalid, or unmatched selectors.
- `src/browser.ts`: `ChromeBrowser` `Context.Service` launching sandboxed headless Chrome (`channel: "chrome"`, `chromiumSandbox: true`) with `Effect.acquireRelease` teardown.
- `src/dom-collect.ts`: browser-executed collectors for label boxes, SVG text samples, HTML ancestor background layers, table cells, and overflow metrics inside audit roots.
- `src/dom-scope.ts`: shared page-side traversal piercing nested open shadow roots and slots so collectors and underlay lookups stay aligned.
- `src/figure-checks.ts`: browser-executed collector and `render/uninspectable-figure` (`cantTell`) check for `<canvas>`, SVG data-URI `<img>`, and path-outlined zero-`<text>` SVGs.
- `src/inspect-dom.ts`: orchestrates Playwright `page.evaluate` calls across `dom-collect.ts`, `figure-checks.ts`, and `svg-underlay.ts`.
- `src/svg-underlay.ts`: SVG geometry hit-testing (`SVGGeometryElement.isPointInFill`), clip-path resolution, and underlay paint classification.
- `src/render-checks.ts`: label overlap (`rbush` + 4-corner SAT), SVG text contrast/rotation, numeric table alignment/tabular-nums, viewport overflow, and offline-resource checks.
- `src/page-audit.ts`: `lintRenderedPage` auditing a caller-owned Playwright `Page` or `Frame` (optionally scoped by `rootSelector`) with a 15-second timeout, `axe-core` `svg-img-alt` configuration, and `window.axe` restoration on the audited frame. A `Page` uses `AxeBuilder`; a `Frame` runs `axe-core` directly in its own document and reports nested frames as `cantTell` `a11y/frame-tested`.
- `src/lint-rendered.ts`: creates an `offline: true`, route-aborted, 15-second time-bounded Playwright context around `lintRenderedPage` for standalone HTML/SVG inputs.
- `src/render-error.ts`: `RenderLintError` tagged error (`launch`, `load`, `axe`, `inspect`, `timeout`).

## Rules

- Never pass `--no-sandbox` to Chrome, and never remove `offline: true` or `context.route("**/*", ...)` abort isolation from `lintRenderedHtml`.
- Never reimplement checks already owned by `axe-core` (`svg-img-alt`, `td-has-header`, `th-has-data-cells`, HTML `color-contrast`, etc.).
- Add both failing and clean adversarial fixtures in `src/lint-rendered.test.ts` or `src/page-audit.test.ts` for every new check. Cover `Frame` behavior in `src/frame-audit.test.ts`.
