import {
  afterAll,
  beforeAll,
  describe,
  expect,
  onTestFinished,
  test,
} from "bun:test";

import { ruleProfileSchema } from "@xvx/core";
import type { Diagnostic } from "@xvx/core";
import { chromium } from "playwright";
import type { Browser } from "playwright";

import { checkFigure, checkPage } from "./playwright.ts";
import type { CheckPageOptions } from "./playwright.ts";

const STEEP = "layout/no-steep-rotated-labels";
const CONTRAST = "perception/svg-text-contrast";
const IMAGE_ALT = "a11y/image-alt";
const UNINSPECTABLE = "render/uninspectable-figure";
const FIXTURE_URL = "https://fixture.invalid/report?tab=1#chart";

const PAGE = `<!doctype html><html lang="en"><head><title>Fixture</title></head><body style="background:#ffffff;margin:0"><main><h1>Fixture</h1>
<section id="clean"><svg role="img" aria-label="Clean" width="200" height="40"><text x="10" y="20" fill="#111111" font-size="14">Clean</text></svg></section>
<section id="bad">
  <img id="bad-img" width="20" height="20" src="data:image/png;base64,AA==" />
  <svg role="img" aria-label="Bad" width="300" height="80">
    <text id="bad-pale" x="10" y="20" fill="#eeeeee" font-size="14">Pale</text>
    <text id="bad-steep" x="150" y="70" fill="#111111" font-size="14" transform="rotate(-60 150 70)">Steep</text>
  </svg>
  <canvas id="bad-canvas" width="200" height="100"></canvas>
</section></main></body></html>`;

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true });
}, 30_000);

afterAll(async () => {
  await browser.close();
});

const openPage = async (html = PAGE) => {
  const context = await browser.newContext({ offline: true });

  onTestFinished(async () => {
    await context.close();
  });

  const page = await context.newPage();
  await page.setContent(html);

  return page;
};

const summarize = (diagnostics: readonly Diagnostic[]) =>
  diagnostics
    .map(
      ({ location, outcome, ruleId, severity }) =>
        `${ruleId} ${severity} ${outcome} ${location.selector}`
    )
    .toSorted();

const ruleIds = (diagnostics: readonly Diagnostic[]) =>
  diagnostics.map((item) => item.ruleId).toSorted();

const readUris = (diagnostics: readonly Diagnostic[]) => [
  ...new Set(diagnostics.map((item) => item.location.uri)),
];

const BAD_FIGURE = [
  `${IMAGE_ALT} error failed #bad-img`,
  `${STEEP} warning failed #bad-steep`,
  `${CONTRAST} error failed #bad-pale`,
  `${UNINSPECTABLE} note cantTell #bad-canvas`,
];

describe("checkPage", () => {
  test("resolves with error, warning, and cantTell diagnostics instead of rejecting", async () => {
    const page = await openPage();

    expect(summarize(await checkPage(page))).toEqual(BAD_FIGURE);
    expect(page.isClosed()).toBe(false);
  });

  test("scopes the audit to rootSelector", async () => {
    const page = await openPage();

    expect(await checkPage(page, { rootSelector: "#clean" })).toEqual([]);
    expect(summarize(await checkPage(page, { rootSelector: "#bad" }))).toEqual(
      BAD_FIGURE
    );
  });

  test("filters diagnostics by profile and accepts every catalog profile", async () => {
    const reported = await Promise.all(
      ruleProfileSchema.literals.map(async (profile) => {
        const page = await openPage();

        return [profile, ruleIds(await checkPage(page, { profile }))] as const;
      })
    );

    const every = [IMAGE_ALT, STEEP, CONTRAST, UNINSPECTABLE];

    expect(Object.fromEntries(reported)).toEqual({
      accessibility: [IMAGE_ALT, CONTRAST, UNINSPECTABLE],
      analytical: [CONTRAST, UNINSPECTABLE],
      default: every,
      publication: every,
      strict: every,
    });
  });

  test("reports page.url() by default and an explicit uri when given", async () => {
    const page = await openPage();

    expect(readUris(await checkPage(page))).toEqual(["about:blank"]);

    await page.context().setOffline(false);
    await page.route("**/*", async (route) => {
      await route.fulfill({ body: PAGE, contentType: "text/html" });
    });
    await page.goto(FIXTURE_URL);

    expect(readUris(await checkPage(page))).toEqual([FIXTURE_URL]);
    expect(readUris(await checkFigure(page, "#bad"))).toEqual([FIXTURE_URL]);
    expect(readUris(await checkPage(page, { uri: "report.html" }))).toEqual([
      "report.html",
    ]);
    expect(
      readUris(await checkFigure(page, "#bad", { uri: "figure.html" }))
    ).toEqual(["figure.html"]);
  });
});

describe("checkFigure", () => {
  test("reports only the selected figure and honors its profile", async () => {
    const page = await openPage();

    expect(await checkFigure(page, "#clean")).toEqual([]);
    expect(summarize(await checkFigure(page, "#bad"))).toEqual(BAD_FIGURE);
    expect(
      ruleIds(await checkFigure(page, "#bad", { profile: "analytical" }))
    ).toEqual([CONTRAST, UNINSPECTABLE]);
  });

  test("keeps its root when wider checkPage options are passed", async () => {
    const page = await openPage();
    const options: CheckPageOptions = { rootSelector: "#bad" };

    expect(await checkFigure(page, "#clean", options)).toEqual([]);
  });
});

const openFrame = async (attributes: string) => {
  const page = await openPage(
    `<!doctype html><html lang="en"><head><title>Host</title></head><body><img id="host-img" src="data:image/png;base64,AA==" /><iframe name="figure" title="Figure" width="800" height="600" ${attributes}></iframe></body></html>`
  );

  const frame = page.frame({ name: "figure" });

  if (frame === null) {
    throw new TypeError("Missing fixture frame");
  }

  return { frame, page };
};

describe("Playwright frames", () => {
  test("audits only the frame document through checkPage and checkFigure", async () => {
    const { frame } = await openFrame(`srcdoc="${Bun.escapeHTML(PAGE)}"`);

    expect(summarize(await checkPage(frame))).toEqual(BAD_FIGURE);
    expect(await checkPage(frame, { rootSelector: "#clean" })).toEqual([]);
    expect(await checkFigure(frame, "#clean")).toEqual([]);
    expect(summarize(await checkFigure(frame, "#bad"))).toEqual(BAD_FIGURE);
    expect(
      ruleIds(await checkFigure(frame, "#bad", { profile: "analytical" }))
    ).toEqual([CONTRAST, UNINSPECTABLE]);
  });

  test("reports frame.url() by default, about:blank without one, and an explicit uri when given", async () => {
    const { frame, page } = await openFrame("");

    await frame.setContent(PAGE);
    expect(readUris(await checkPage(frame))).toEqual(["about:blank"]);

    await page.context().setOffline(false);
    await page.route("**/*", async (route) => {
      await route.fulfill({ body: PAGE, contentType: "text/html" });
    });
    await frame.goto(FIXTURE_URL);

    expect(page.url()).toBe("about:blank");
    expect(readUris(await checkPage(frame))).toEqual([FIXTURE_URL]);
    expect(readUris(await checkFigure(frame, "#bad"))).toEqual([FIXTURE_URL]);
    expect(
      readUris(await checkFigure(frame, "#bad", { uri: "figure.html" }))
    ).toEqual(["figure.html"]);
  });

  test("rejects with RenderLintError for host-only selectors and detached frames", async () => {
    const { frame, page } = await openFrame(`srcdoc="${Bun.escapeHTML(PAGE)}"`);
    const failure = { _tag: "RenderLintError", stage: "inspect" };

    await expect(checkFigure(frame, "#host-img")).rejects.toMatchObject({
      ...failure,
      cause: "rootSelector matched no elements: #host-img",
    });

    await page.setContent(PAGE);
    expect(frame.isDetached()).toBe(true);
    await expect(checkPage(frame)).rejects.toMatchObject(failure);
    await expect(checkFigure(frame, "#bad")).rejects.toMatchObject(failure);
  });
});

describe("operational failures", () => {
  test.each([
    ["", "rootSelector must not be empty"],
    ["#bad[", "rootSelector is not a valid CSS selector: #bad["],
    ["#missing", "rootSelector matched no elements: #missing"],
  ])(
    "rejects with RenderLintError for the root %p",
    async (rootSelector, cause) => {
      const page = await openPage();
      const failure = { _tag: "RenderLintError", cause, stage: "inspect" };

      await expect(checkFigure(page, rootSelector)).rejects.toMatchObject(
        failure
      );
      await expect(checkPage(page, { rootSelector })).rejects.toMatchObject(
        failure
      );
    }
  );

  test("rejects with RenderLintError when the page is closed", async () => {
    const page = await openPage();
    await page.close();

    const failure = { _tag: "RenderLintError", stage: "inspect" };

    await expect(checkPage(page)).rejects.toMatchObject(failure);
    await expect(checkFigure(page, "#bad")).rejects.toMatchObject(failure);
  });
});
