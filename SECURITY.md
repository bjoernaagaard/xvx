# Security policy

## Supported versions

Only the latest `0.2.x` release and `main` receive security fixes.

## Reporting a vulnerability

Report vulnerabilities privately using [GitHub Private Vulnerability Reporting](https://github.com/bjoernaagaard/xvx/security/advisories/new) rather than opening a public issue. Include reproduction steps, the failing input or command, and the concrete security impact.

## Security boundaries

- **Untrusted figure inputs**: Vega-Lite and Vega JSON specifications, Jupyter notebooks, HTML documents, and SVG files passed to `xvx check` are treated as untrusted input.
- **Offline spec evaluation**: `@xvx/spec` configures Spectral with an empty offline `Resolver({ resolvers: {} })` (disabling remote/file `$ref` dereferencing) and passes an offline `vega.loader` to `new View(...)` that rejects both HTTP and local filesystem `data.url` loads (emitting `cantTell` rather than silently passing).
- **Interpreted expressions**: Vega and Vega-Lite expressions run as a parsed AST through `vega-interpreter`, never through `new Function`. See [Spec evaluation limits](#spec-evaluation-limits).
- **Static notebooks**: `.ipynb` inputs are read as data and their cells are never executed. See [Jupyter notebooks](#jupyter-notebooks).
- **Sandboxed offline browser rendering (XVX-owned browser)**: `xvx check` and `lintRenderedHtml` in `@xvx/render` launch headless Chrome with `chromiumSandbox: true` (OS sandbox enabled; never `--no-sandbox`), set `offline: true` on every Playwright browser context, abort all intercepted network requests (`context.route("**/*", ...)`), and bound page evaluation with a 15-second `Effect.timeoutOrElse`.
- **Caller-owned Playwright pages and frames**: `checkPage` and `checkFigure` from `xvx-lint/playwright`, and `lintRenderedPage` in `@xvx/render`, audit a `Page` or `Frame` that the caller already opened. They provide none of the browser isolation above. See [Caller-owned page audits](#caller-owned-page-audits).
- **JavaScript inside rendered HTML**: `axe-core` injects its audit script into the Playwright page context, so inline scripts inside an untrusted HTML document may still execute within Chrome's sandboxed, offline, time-bounded page context. Treat `xvx check` on untrusted HTML as local sandboxed analysis, not a multi-tenant service without additional OS isolation.
- **Schema boundary**: External JSON payloads are validated through `packages/core/src/schema/decode.ts` using Effect `Schema` (`Schema.Finite`, strict/lenient decoders) and Effect's native `SchemaIssue.makeFormatterStandardSchemaV1` without echoing rejected input values. Raw `JSON.parse` is banned in production code.
- **Supply-chain pins**: `bunfig.toml` enforces exact dependency pins and a 72-hour `minimumReleaseAge`, with explicit exemptions for fast-moving core toolchain packages (`@types/bun`, `ultracite`, `@interfere/landmines`, `effect`, `@effect/platform-bun`, `@effect/platform-node-shared`, `@effect/tsgo`). GitHub Actions workflows and `.pre-commit-config.yaml` pin external repos and actions to full commit SHAs with minimal per-job permissions (`contents: read` for CI; `contents: write` and `id-token: write` scoped strictly to release publishing and npm OIDC provenance).
- **Local reference corpus**: `/sources/` is strictly local and excluded by `.gitignore`, `.ignore`, and the `forbid-copyrighted-sources` pre-commit hook.

## Spec evaluation limits

**`xvx check` has no CPU or memory limit for spec evaluation. When you evaluate hostile specs, run it under external CPU, memory, and time limits.** Vega transforms, regular expressions, and combinations of allowed operators run synchronously, so XVX cannot interrupt them.

XVX does reject the known expansive constructs before or during evaluation:

| Limit | Value |
| --- | --- |
| Operators, inline rows, and `sequence` values together | 50,000 per spec |
| Interpreted expression work | 2,000,000 units per spec |
| Rejected transforms | `cross`, `force`, `wordcloud`, `contour`, `kde2d`, `isocontour`, and `graticule` with custom parameters |
| Rejected expression functions | `timeSequence`, `utcSequence`, `modify`, `setdata` |
| Rejected data formats | `csv`, `tsv`, and `dsv`, whose parser compiles code from the header row |

A spec over a limit gets a `cantTell` `spec/incomplete-evaluation` notice, not a pass.

## Jupyter notebooks

XVX decodes `.ipynb` files and `--input-format ipynb` input as `nbformat` 4 JSON and reads only the saved `display_data` and `execute_result` outputs of code cells. It never starts a kernel or executes a cell, and it ignores cell sources, attachments, streams, and errors.

Each output goes to one engine with the isolation described above: Vega-Lite and Vega to offline spec evaluation, SVG and HTML to the sandboxed offline browser. Scripts inside a saved HTML output run there, as they do for `.html` files. Raster images are reported as `cantTell` and never decoded.

| Limit | Value |
| --- | --- |
| Notebook file or standard input | 16 MiB, enforced while reading and before parsing |
| Cells | 10,000 |
| Figure outputs, including raster images | 200 |
| Extracted payload | 8 MiB per output |

Exceeding a limit, a different `nbformat`, or an invalid notebook exits `3`. These decoding errors do not echo notebook content. Each rendered output has its own 15-second timeout, so a notebook with many slow outputs can still take minutes.

## Caller-owned page audits

**Before you audit untrusted content with `checkPage` or `checkFigure`, isolate the browser context yourself.** Use a sandboxed browser and a fresh context without credentials, set `offline: true`, and abort routes that the audit does not need. To have XVX apply its own isolation, save the figure to a file and run `xvx check` instead.

| Control | `xvx check` / `lintRenderedHtml` | `checkPage` / `checkFigure` / `lintRenderedPage` |
| --- | --- | --- |
| Browser launch flags and OS sandbox | XVX (`chromiumSandbox: true`) | Caller |
| Network and route isolation | XVX (`offline: true`, all routes aborted) | Caller |
| Navigation, CSP, cookies, and credentials | XVX (fresh context, no navigation to remote URLs) | Caller |
| Page and context lifecycle | XVX | Caller |
| 15-second audit timeout | XVX | XVX |

On a caller-owned `Page` or `Frame`, XVX only:

- injects `axe-core` and restores any preloaded `window.axe` on the audited frame, which is the main frame of a `Page`. Child frames of a `Page` are not restored;
- runs read-only DOM queries. With `rootSelector`, it reports only content inside the matching elements but still reads their ancestors to resolve backgrounds;
- stops waiting after 15 seconds and rejects with `RenderLintError`. The timeout does not close the page or stop its scripts.

XVX never navigates, reroutes, or closes the caller's page. When you audit a `Page` with child frames, `axe-core` briefly opens and closes a blank page in the same context to merge results.

When you audit a `Frame`, XVX runs `axe-core` directly inside that frame's document, whatever its origin, and opens no extra page:

- The parent and sibling frames are not audited.
- Frames nested in the audited frame are not entered. Each one in scope is reported as a `cantTell` `a11y/frame-tested` notice, so audit it separately.
- A frame that is detached, has no rendered size, or cannot run scripts (sandboxed without `allow-scripts`) rejects with `RenderLintError`.

The audit runs in the page's own JavaScript context, so a hostile page can interfere with its result. Do not use a clean result from an untrusted page as a security decision.
