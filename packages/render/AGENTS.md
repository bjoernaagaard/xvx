# `@xvx/render` agent guide

Layer 1 rendered HTML/SVG figure linter. May import `@xvx/core` only (never `@xvx/spec` or `xvx-lint`). This is the only package whose `tsconfig.json` includes `"DOM"`.

## Ownership

- `src/audit-roots.ts`: resolves audit root elements from an optional CSS `rootSelector`, failing with `RenderLintError` on empty, invalid, or unmatched selectors.
- `src/browser.ts`: `ChromeBrowser` `Context.Service` launching sandboxed headless Chrome (`channel: "chrome"`, `chromiumSandbox: true`) with `Effect.acquireRelease` teardown.
- `src/dom-collect.ts`: browser-executed collectors for label boxes (including HTML `Range` boxes and multi-`<tspan>` SVG boxes), SVG `<text>`/`<use>` samples (with screen-scaled font size and `<tspan>` paint resolution), HTML ancestor background layers, visible table cells with effective text-owner styles, and overflow metrics inside audit roots.
- `src/dom-scope.ts`: shared page-side traversal piercing nested open shadow roots and slots, overflow-clipping intersection, and visible text-node collection so collectors and underlay lookups stay aligned.
- `src/figure-checks.ts`: browser-executed collector and `render/uninspectable-figure` (`cantTell`) check for `<canvas>`, SVG data-URI `<img>`, and path-outlined zero-`<text>` SVGs.
- `src/inspect-dom.ts`: orchestrates Playwright `page.evaluate` calls across `dom-collect.ts`, `figure-checks.ts`, and `svg-underlay.ts`.
- `src/svg-underlay.ts`: multi-point SVG geometry hit-testing (`isPointInFill` and `isPointInStroke`), clip-path and occlusion evaluation, cross-SVG overlap abstention, and underlay paint classification.
- `src/render-checks.ts`: label overlap (`rbush` + 4-corner SAT), SVG text contrast/rotation (with `cantTell` abstention on ambiguous vertical rows, `<use>` text, and mixed `<tspan>`s), numeric table alignment/tabular-nums, viewport overflow, and offline-resource checks.
- `src/page-audit.ts`: `lintRenderedPage` auditing a caller-owned Playwright `Page` or `Frame` (optionally scoped by `rootSelector`) with a 15-second timeout, `axe-core` `svg-img-alt` and `frame-tested` configuration, and `window.axe` restoration across the audited frame and writable child frames of a `Page`. A `Page` uses `AxeBuilder`; a `Frame` runs `axe-core` directly in its own document and reports nested frames as `cantTell` `a11y/frame-tested`.
- `src/lint-rendered.ts`: creates an `offline: true`, route-aborted, 15-second time-bounded Playwright context around `lintRenderedPage` for standalone HTML/SVG inputs.
- `src/render-error.ts`: `RenderLintError` tagged error (`launch`, `load`, `axe`, `inspect`, `timeout`).

## Rules

- Never pass `--no-sandbox` to Chrome, and never remove `offline: true` or `context.route("**/*", ...)` abort isolation from `lintRenderedHtml`.
- Never reimplement checks already owned by `axe-core` (`svg-img-alt`, `td-has-header`, `th-has-data-cells`, HTML `color-contrast`, etc.).
- Add both failing and clean adversarial fixtures in `src/lint-rendered.test.ts` or `src/page-audit.test.ts` for every new check. Cover `Frame` behavior in `src/frame-audit.test.ts`.
