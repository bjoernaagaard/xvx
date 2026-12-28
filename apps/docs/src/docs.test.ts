import { afterAll, beforeAll, describe, expect } from "bun:test";
import path from "node:path";

import {
  filterDiagnosticsByProfile,
  formatRuleCitations,
  RULE_CATALOG,
} from "@xvx/core";
import { effectTest } from "@xvx/core/testing";
import { lintRenderedPage } from "@xvx/render";
import { lintVegaLiteSpec } from "@xvx/spec";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { chromium } from "playwright";
import type { Browser, Page } from "playwright";

const REPO = path.join(import.meta.dir, "../../..");
const DIST = path.join(import.meta.dir, "../dist");
const FIXTURES = path.join(import.meta.dir, "fixtures");
const DOCS_DIR = path.join(import.meta.dir, "content/docs");
const CLI_ENTRY = path.join(REPO, "apps/xvx/src/index.ts");
const ORIGIN = "https://bjoernaagaard.github.io/xvx";
const HOOK_TIMEOUT_MS = 120_000;

const SAMPLED_ROUTES = [
  "/",
  "/start/install/",
  "/start/cli/",
  "/start/profiles-and-exit-codes/",
  "/integrations/playwright/",
  "/integrations/notebooks/",
  "/integrations/python-r/",
  "/integrations/quarto-ci/",
  "/reference/rules/",
  "/reference/axe-rules/",
  "/reference/bibliography/",
  "/reference/sarif/",
  "/reference/architecture/",
  "/security/trust-model/",
  "/security/contributing/",
] as const;

const CLI_CASES = [
  { fixture: "bar-fail.vl.json", profile: "default" },
  { fixture: "contrast-fail.svg", profile: "default" },
  { fixture: "facets-fail.vl.json", profile: "strict" },
] as const;

let browser: Browser;
const cliOutputs = new Map<string, string>();

const runSingleCli = async (fixture: string, profile: string) => {
  const child = Bun.spawn(
    [
      "bun",
      CLI_ENTRY,
      "check",
      fixture,
      "--profile",
      profile,
      "--format",
      "text",
    ],
    {
      cwd: FIXTURES,
      stderr: "pipe",
      stdout: "pipe",
      timeout: 25_000,
    }
  );

  const [stdout, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
  ]);

  return { exitCode, stdout: Bun.stripANSI(stdout).trim() };
};

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true });

  const results = await Promise.all(
    CLI_CASES.map(async (item) => ({
      key: `${item.fixture}:${item.profile}`,
      result: await runSingleCli(item.fixture, item.profile),
    }))
  );

  for (const entry of results) {
    cliOutputs.set(entry.key, entry.result.stdout);
  }
}, HOOK_TIMEOUT_MS);

afterAll(async () => {
  await browser?.close();
});

const resolveAsset = async (url: string) => {
  const pathname = new URL(url).pathname.replace(/^\/xvx/u, "");
  const clean = pathname.endsWith("/") ? `${pathname}index.html` : pathname;
  const candidate = path.join(DIST, clean);
  const file = Bun.file(candidate);

  return (await file.exists())
    ? file
    : Bun.file(path.join(candidate, "index.html"));
};

const waitForSettledPage = async (page: Page) => {
  await page.evaluate("document.fonts.ready");
  await page.waitForFunction(
    `(() => {
      const diagrams = [...document.querySelectorAll("pre.mermaid")];
      if (diagrams.some((el) => el.getAttribute("data-processed") !== "true")) {
        return false;
      }
      const codeBlocks = [...document.querySelectorAll(".expressive-code pre")];
      return codeBlocks.every(
        (el) => el.scrollWidth <= el.clientWidth || el.tabIndex === 0
      );
    })()`,
    undefined,
    { timeout: 10_000 }
  );
};

const verifyMermaidDiagrams = async (page: Page) => {
  const result = await page.evaluate<
    readonly {
      readonly desc: string;
      readonly hasError: boolean;
      readonly hasSvg: boolean;
      readonly title: string;
    }[]
  >(`(() => [...document.querySelectorAll("pre.mermaid")].map((el) => {
      const svg = el.querySelector(":scope > svg");
      return {
        desc: svg?.querySelector("desc")?.textContent?.trim() ?? "",
        hasError: Boolean(el.querySelector(".error-icon, .error-text")),
        hasSvg: Boolean(svg),
        title: svg?.querySelector("title")?.textContent?.trim() ?? "",
      };
    }))()`);

  for (const diagram of result) {
    expect(diagram.hasSvg).toBe(true);
    expect(diagram.hasError).toBe(false);
    expect(diagram.title.length).toBeGreaterThan(0);
    expect(diagram.desc.length).toBeGreaterThan(0);
  }
};

const verifyCliBoxes = async (page: Page) => {
  const boxes = await page.evaluate<
    readonly {
      readonly fixture: string;
      readonly profile: string;
      readonly text: string;
    }[]
  >(`(() => [...document.querySelectorAll("[data-xvx-cli-fixture]")].map((el) => ({
      fixture: el.getAttribute("data-xvx-cli-fixture") ?? "",
      profile: el.getAttribute("data-xvx-cli-profile") ?? "default",
      text: el.textContent?.trim() ?? "",
    })))()`);

  for (const box of boxes) {
    const expected = cliOutputs.get(`${box.fixture}:${box.profile}`);
    expect(expected).toBeDefined();
    expect(box.text).toBe(expected ?? "");
  }
};

const auditPageRoute = (page: Page, uri: string) =>
  Effect.gen(function* auditSingleRoute() {
    yield* Effect.promise(async () => {
      await page.goto(uri, { waitUntil: "load" });
      await waitForSettledPage(page);
      await verifyMermaidDiagrams(page);
      await verifyCliBoxes(page);
    });

    const intact = yield* TestClock.withLive(lintRenderedPage(page, { uri }));

    const intactOverflow = intact.filter(
      (d) =>
        d.ruleId === "dashboard/no-horizontal-overflow" &&
        d.outcome === "failed"
    );

    expect(intactOverflow).toEqual([]);

    const expectedFailRules = yield* Effect.promise(
      async () =>
        await page.evaluate<readonly string[]>(
          `[...document.querySelectorAll("[data-xvx-expect-fail]")].map((el) => el.getAttribute("data-xvx-expect-fail") ?? "")`
        )
    );

    for (const [index, ruleId] of expectedFailRules.entries()) {
      const selector = `[data-xvx-expect-fail]:nth-of-type(${index + 1})`;

      const demoDiagnostics = yield* TestClock.withLive(
        lintRenderedPage(page, { rootSelector: selector, uri })
      );

      expect(demoDiagnostics.map((d) => d.ruleId)).toContain(ruleId);
    }

    if (expectedFailRules.length > 0) {
      yield* Effect.promise(async () => {
        await page.evaluate(
          `document.querySelectorAll("[data-xvx-expect-fail]").forEach((el) => el.remove())`
        );
      });
    }

    const remaining =
      expectedFailRules.length > 0
        ? yield* TestClock.withLive(lintRenderedPage(page, { uri }))
        : intact;

    const blockingA11y = filterDiagnosticsByProfile(
      remaining,
      "accessibility"
    ).filter((d) => d.outcome === "failed" && d.severity === "error");

    expect(blockingA11y).toEqual([]);

    const tableWarnings = remaining.filter(
      (d) =>
        (d.ruleId === "table/numeric-right-align" ||
          d.ruleId === "table/tabular-nums") &&
        d.outcome === "failed"
    );

    expect(tableWarnings).toEqual([]);
  });

const auditMatrix = (
  colorScheme: "dark" | "light",
  viewport: { readonly height: number; readonly width: number }
) =>
  Effect.gen(function* runMatrixAudit() {
    const blockedUrls: string[] = [];
    const missingAssets: string[] = [];

    const context = yield* Effect.promise(
      async () =>
        await browser.newContext({
          colorScheme,
          serviceWorkers: "block",
          viewport,
        })
    );

    try {
      yield* Effect.promise(async () => {
        await context.route("**/*", async (route) => {
          const url = route.request().url();

          if (!url.startsWith(`${ORIGIN}/`) && url !== ORIGIN) {
            blockedUrls.push(url);
            await route.abort();

            return;
          }

          const asset = await resolveAsset(url);

          if (!(await asset.exists())) {
            missingAssets.push(url);
            await route.fulfill({ status: 404 });

            return;
          }

          await route.fulfill({
            body: Buffer.from(await asset.arrayBuffer()),
            contentType: asset.type,
            status: 200,
          });
        });
      });

      const page = yield* Effect.promise(async () => await context.newPage());

      for (const route of SAMPLED_ROUTES) {
        yield* auditPageRoute(page, `${ORIGIN}${route}`);
      }

      expect(blockedUrls).toEqual([]);
      expect(missingAssets).toEqual([]);
    } finally {
      yield* Effect.promise(async () => {
        await context.close();
      });
    }
  });

const slugifyHeading = (heading: string) =>
  heading
    .toLowerCase()
    .replaceAll("`", "")
    .replaceAll(/[^a-z0-9\s-]/gu, "")
    .trim()
    .replaceAll(/\s+/gu, "-");

describe("docs site verification", () => {
  effectTest(
    "publishes all 19 rules in llms-full.txt, validates spec/render fixtures, and verifies GitHub repo anchors",
    Effect.gen(function* verifyCatalogFixturesAndLinks() {
      const llms = (yield* Effect.promise(
        async () => await Bun.file(path.join(DIST, "llms-full.txt")).text()
      )).replaceAll(/\\(?<char>[`_*[\]<>])/gu, "$<char>");

      const llmsIndex = yield* Effect.promise(
        async () => await Bun.file(path.join(DIST, "llms.txt")).text()
      );

      expect(llmsIndex.length).toBeGreaterThan(0);

      for (const rule of RULE_CATALOG) {
        expect(llms).toContain(rule.id);
        expect(llms).toContain(rule.summary);
        expect(llms).toContain(rule.remediation);
        const citation = formatRuleCitations(rule.id);

        if (citation.length > 0) {
          expect(llms).toContain(citation);
        }
      }

      const barPass = yield* Effect.promise(
        async () =>
          await Bun.file(path.join(FIXTURES, "bar-pass.vl.json")).text()
      );

      const barFail = yield* Effect.promise(
        async () =>
          await Bun.file(path.join(FIXTURES, "bar-fail.vl.json")).text()
      );

      const facetsPass = yield* Effect.promise(
        async () =>
          await Bun.file(path.join(FIXTURES, "facets-pass.vl.json")).text()
      );

      const facetsFail = yield* Effect.promise(
        async () =>
          await Bun.file(path.join(FIXTURES, "facets-fail.vl.json")).text()
      );

      expect(yield* lintVegaLiteSpec(barPass, "bar-pass.vl.json")).toEqual([]);
      expect(
        (yield* lintVegaLiteSpec(barFail, "bar-fail.vl.json")).map(
          (d) => d.ruleId
        )
      ).toContain("chart/bar-zero-baseline");
      expect(
        filterDiagnosticsByProfile(
          yield* lintVegaLiteSpec(facetsPass, "facets-pass.vl.json"),
          "strict"
        )
      ).toEqual([]);
      expect(
        filterDiagnosticsByProfile(
          yield* lintVegaLiteSpec(facetsFail, "facets-fail.vl.json"),
          "strict"
        ).map((d) => d.ruleId)
      ).toContain("multiples/consistent-facet-scales");

      const glob = new Bun.Glob("**/*.mdx");

      for (const relative of glob.scanSync(DOCS_DIR)) {
        const content = yield* Effect.promise(
          async () => await Bun.file(path.join(DOCS_DIR, relative)).text()
        );

        const matches = content.matchAll(
          /https:\/\/github\.com\/bjoernaagaard\/xvx\/blob\/main\/(?<targetPath>[^)#\s]+)(?:#(?<anchor>[^)\s]+))?/gu
        );

        for (const match of matches) {
          const targetPath = match.groups?.["targetPath"] ?? "";
          const anchor = match.groups?.["anchor"];
          const targetFile = Bun.file(path.join(REPO, targetPath));

          const exists = yield* Effect.promise(
            async () => await targetFile.exists()
          );

          expect(exists).toBe(true);

          if (anchor !== undefined) {
            const text = yield* Effect.promise(
              async () => await targetFile.text()
            );

            const headings = [
              ...text.matchAll(/^#{1,6}\s+(?<heading>.+)$/gmu),
            ].map((item) => slugifyHeading(item.groups?.["heading"] ?? ""));

            expect(headings).toContain(anchor);
          }
        }
      }
    })
  );

  effectTest(
    "detects malformed Mermaid blocks that omit a rendered SVG",
    Effect.gen(function* verifyMalformedMermaidDetection() {
      const context = yield* Effect.promise(
        async () => await browser.newContext({ serviceWorkers: "block" })
      );

      try {
        const page = yield* Effect.promise(async () => await context.newPage());
        yield* Effect.promise(async () => {
          await page.setContent(
            `<pre class="mermaid" data-processed="true">Syntax error in text</pre>`
          );
        });

        const hasSvg = yield* Effect.promise(
          async () =>
            await page.evaluate<boolean>(
              `Boolean(document.querySelector("pre.mermaid > svg"))`
            )
        );

        expect(hasSvg).toBe(false);
      } finally {
        yield* Effect.promise(async () => {
          await context.close();
        });
      }
    })
  );

  effectTest(
    "passes offline self-audit in light mode at 1280px",
    auditMatrix("light", { height: 900, width: 1280 })
  );

  effectTest(
    "passes offline self-audit in dark mode at 1280px",
    auditMatrix("dark", { height: 900, width: 1280 })
  );

  effectTest(
    "passes offline self-audit in light mode at 390px",
    auditMatrix("light", { height: 844, width: 390 })
  );

  effectTest(
    "passes offline self-audit in dark mode at 390px",
    auditMatrix("dark", { height: 844, width: 390 })
  );
});
