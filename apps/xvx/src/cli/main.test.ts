import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { decodeLenientResult, diagnosticSchema } from "@xvx/core";
import { Result, Schema } from "effect";

const REPOSITORY = path.join(import.meta.dir, "../../../..");
const BUNDLED_ENTRY = path.join(REPOSITORY, "apps/xvx/dist/index.js");
const SOURCE_ENTRY = path.join(REPOSITORY, "apps/xvx/src/index.ts");
let cliEntry = BUNDLED_ENTRY;

const rulesListSchema = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ id: Schema.String }))
);

const diagnosticsListSchema = Schema.fromJsonString(
  Schema.Array(diagnosticSchema)
);

interface CliRun {
  readonly exitCode: number;
  readonly stderr: string;
  readonly stdout: string;
}

let fixtureDir = "";
let rulesRes: CliRun;
let specRes: CliRun;
let svgRes: CliRun;
let lintFail: CliRun;
let usageFail: CliRun;
let missingFile: CliRun;
let badJson: CliRun;

const runCli = async (
  args: readonly string[],
  stdin?: string | Uint8Array,
  holdOpen = false
) => {
  const child = Bun.spawn(["bun", cliEntry, ...args], {
    cwd: REPOSITORY,
    env: { ...process.env, DEBUG: "pw:browser" },
    stderr: "pipe",
    stdin: "pipe",
    stdout: "pipe",
    timeout: 25_000,
  });

  if (stdin !== undefined) {
    await child.stdin.write(stdin);
  }

  await (holdOpen ? child.stdin.flush() : child.stdin.end());

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);

  return { exitCode, stderr, stdout } satisfies CliRun;
};

const checkJson = async (...files: string[]) =>
  await runCli(["check", ...files, "--format", "json"]);

const checkStdin = async (
  format: string,
  input: string | Uint8Array,
  ...args: string[]
) =>
  await runCli(
    ["check", "-", "--input-format", format, "--format", "json", ...args],
    input
  );

const cleanSvg =
  '<svg width="200" height="80" role="img" aria-label="Clean SVG"><text x="10" y="30" fill="#111111" font-size="14">Jan</text></svg>';

const barSpec = (scale?: { domain: number[] }) =>
  JSON.stringify({
    data: {
      values: [
        { a: "A", b: 35 },
        { a: "B", b: 39.6 },
      ],
    },
    encoding: {
      x: { field: "a", type: "nominal" },
      y: { field: "b", scale, type: "quantitative" },
    },
    mark: "bar",
  });

const cleanSpec = barSpec();
const badSpec = barSpec({ domain: [34, 40] });
const badSvg = '<svg role="img"></svg>';
const badHtml = "<!doctype html><html><body><main>Figure</main></body></html>";

const cleanHtml =
  '<!doctype html><html lang="en"><title>Chart</title><body><main>Figure</main></body></html>';

const unknownFiles = ["chart.png", "chart.txt", "chart.pdf", "chart"];

const runBatches = async () => {
  const clean = path.join(fixtureDir, "clean.vl.json");
  const truncated = path.join(fixtureDir, "truncated.vl.json");
  const plain = path.join(fixtureDir, "plot.JSON");
  const html = path.join(fixtureDir, "plot.HTM");
  const svg = path.join(fixtureDir, "plot.SvG");
  const malformed = path.join(fixtureDir, "malformed.json");
  const page = path.join(fixtureDir, "plot.html");

  await Promise.all([
    Bun.write(plain, badSpec),
    Bun.write(html, badHtml),
    Bun.write(page, cleanHtml),
    Bun.write(svg, badSvg),
  ]);

  const [
    specs,
    text,
    mixedFailure,
    singleFailure,
    unsupported,
    cleanBatch,
    single,
    rendered,
    mixed,
  ] = await Promise.all([
    checkJson(clean, plain, truncated),
    runCli(["check", plain, truncated]),
    checkJson("missing.html", plain, malformed, "bad.csv", truncated),
    runCli(["check", malformed, "--format", "sarif"]),
    checkJson(...unknownFiles),
    checkJson(clean, clean),
    checkJson(plain),
    checkJson(html, page, svg),
    runCli(["check", svg, plain, "bad.pdf", html, "--format", "sarif"]),
  ]);

  return {
    cleanBatch,
    html,
    mixed,
    mixedFailure,
    plain,
    rendered,
    single,
    singleFailure,
    specs,
    svg,
    text,
    truncated,
    unsupported,
  };
};

const runStdinChecks = async () => {
  const emptyFile = path.join(fixtureDir, "empty.svg");
  await Bun.write(emptyFile, "");

  const [
    invalidSvgs,
    usage,
    [spec, namedSpec, validSpec, invalid, incomplete, oversized],
    [svg, html],
  ] = await Promise.all([
    Promise.all([
      checkJson(emptyFile),
      checkStdin("svg", ""),
      checkStdin("svg", "  \n\t "),
      checkStdin("svg", "not svg"),
      checkStdin("svg", "<html><body>hi</body></html>"),
      checkStdin("svg", '<!-- <svg/> --><div title="<svg>"></div><svgx/>'),
    ]),
    Promise.all([
      checkJson("not-read.png", "-"),
      checkJson("-", "-", "--input-format", "svg"),
      checkJson("not-read.png", "--input-format", "html"),
      checkJson("not-read.png", "--stdin-filename", "plot.svg"),
      checkJson("-", "--input-format", "png"),
      checkJson(),
    ]),
    Promise.all([
      checkStdin("vl.json", badSpec),
      checkStdin(
        "vl.json",
        badSpec,
        "--stdin-filename",
        "spec.input",
        path.join(fixtureDir, "clean.vl.json")
      ),
      checkStdin("vl.json", cleanSpec.padEnd(16 * 1024 * 1024)),
      checkStdin("svg", new Uint8Array([255])),
      checkStdin("html", new Uint8Array([226, 130])),
      runCli(
        ["check", "-", "--input-format", "svg"],
        new Uint8Array(16 * 1024 * 1024 + 1).fill(97),
        true
      ),
    ]),
    Promise.all([checkStdin("svg", badSvg), checkStdin("html", badHtml)]),
  ]);

  const [validSvg, validHtml] = await Promise.all([
    checkStdin(
      "svg",
      `<?xml version="1.0"?><!DOCTYPE svg><!-- chart -->${cleanSvg}`,
      "--stdin-filename",
      "custom.svg"
    ),
    checkStdin("html", cleanHtml, "--stdin-filename", "custom.html"),
  ]);

  return {
    html,
    incomplete,
    invalid,
    invalidSvgs,
    namedSpec,
    oversized,
    spec,
    svg,
    usage,
    validHtml,
    validSpec,
    validSvg,
  };
};

let batches: Awaited<ReturnType<typeof runBatches>>;
let streams: Awaited<ReturnType<typeof runStdinChecks>>;

beforeAll(async () => {
  cliEntry = (await Bun.file(BUNDLED_ENTRY).exists())
    ? BUNDLED_ENTRY
    : SOURCE_ENTRY;
  fixtureDir = await mkdtemp(path.join(tmpdir(), "xvx-cli-"));

  await Promise.all([
    Bun.write(path.join(fixtureDir, "clean.vl.json"), cleanSpec),
    Bun.write(path.join(fixtureDir, "truncated.vl.json"), badSpec),
    Bun.write(path.join(fixtureDir, "malformed.json"), "{ invalid json"),
    Bun.write(path.join(fixtureDir, "clean.svg"), cleanSvg),
  ]);

  [rulesRes, specRes, svgRes, lintFail, usageFail, missingFile, badJson] =
    await Promise.all([
      runCli(["rules", "--format", "json", "--profile", "strict"]),
      runCli([
        "check",
        "--format",
        "sarif",
        path.join(fixtureDir, "clean.vl.json"),
      ]),
      runCli(["check", "--format", "json", path.join(fixtureDir, "clean.svg")]),
      runCli(["check", path.join(fixtureDir, "truncated.vl.json")]),
      runCli(["check", "--unknown-flag"]),
      runCli(["check", path.join(fixtureDir, "does-not-exist.json")]),
      runCli(["check", path.join(fixtureDir, "malformed.json")]),
    ]);
  batches = await runBatches();
  streams = await runStdinChecks();
}, 60_000);

afterAll(async () => {
  if (fixtureDir.length > 0) {
    await rm(fixtureDir, { force: true, recursive: true });
  }
});

describe("xvx CLI", () => {
  test("lists rules and checks clean spec and clean SVG with exit 0", () => {
    expect(rulesRes.exitCode).toBe(0);
    expect(
      Result.getOrThrow(
        decodeLenientResult("cli.rules", rulesListSchema)(rulesRes.stdout)
      ).length
    ).toBeGreaterThanOrEqual(16);

    expect(specRes.exitCode).toBe(0);
    expect(
      Result.getOrThrow(
        decodeLenientResult("cli.sarif", sarifSchema)(specRes.stdout)
      ).version
    ).toBe("2.1.0");

    expect(svgRes.exitCode).toBe(0);
    expect(
      Result.getOrThrow(
        decodeLenientResult("cli.svg", diagnosticsListSchema)(svgRes.stdout)
      )
    ).toHaveLength(0);
  });

  test("returns exit 1 on blocking lint failures, exit 2 on invalid usage, and exit 3 on input errors", () => {
    expect(lintFail.exitCode).toBe(1);
    expect(lintFail.stdout).toContain("chart/bar-zero-baseline");
    expect(usageFail.exitCode).toBe(2);
    expect(usageFail.stdout).toBe("");
    expect(usageFail.stderr.length).toBeGreaterThan(0);
    expect(missingFile.exitCode).toBe(3);
    expect(missingFile.stdout).toBe("");
    expect(badJson.exitCode).toBe(3);
    expect(badJson.stdout).toBe("");
  });
});

const diagnosticUris = (run: CliRun) => {
  const diagnostics = Result.getOrThrow(
    decodeLenientResult("cli.batch", diagnosticsListSchema)(run.stdout)
  );

  return [...new Set(diagnostics.map((item) => item.location.uri))];
};

const sarifSchema = Schema.fromJsonString(
  Schema.Struct({
    runs: Schema.Array(
      Schema.Struct({
        results: Schema.Array(
          Schema.Struct({
            locations: Schema.Array(
              Schema.Struct({
                physicalLocation: Schema.Struct({
                  artifactLocation: Schema.Struct({ uri: Schema.String }),
                }),
              })
            ),
          })
        ),
      })
    ),
    version: Schema.String,
  })
);

describe("xvx check batches", () => {
  test("keeps single and batched spec JSON flat and in order without Chrome", () => {
    const { cleanBatch, plain, single, specs, truncated } = batches;
    expect(single.exitCode).toBe(1);
    expect(diagnosticUris(single)).toEqual([plain]);
    expect(specs.exitCode).toBe(1);
    expect(diagnosticUris(specs)).toEqual([plain, truncated]);
    expect(specs.stderr).not.toContain("<launching>");
    expect(cleanBatch.exitCode).toBe(0);
    expect(diagnosticUris(cleanBatch)).toEqual([]);
    expect(cleanBatch.stderr).not.toContain("<launching>");
  });

  test("attributes text diagnostics to their files", () => {
    expect(batches.text.exitCode).toBe(1);
    expect(batches.text.stdout).toContain(batches.plain);
    expect(batches.text.stdout).toContain(batches.truncated);
  });

  test("shares one scoped Chrome session for HTML and SVG even in a mixed batch with an error", () => {
    const { html, mixed, rendered, svg } = batches;
    expect(rendered.exitCode).toBe(1);
    expect(diagnosticUris(rendered)).toEqual([html, svg]);

    for (const run of [rendered, mixed]) {
      expect(run.stderr.match(/<launching>/gu)).toHaveLength(1);
      expect(run.stderr).toContain("<gracefully close end>");
    }
  });

  test("emits one SARIF log preserving all successful inputs across a failure", () => {
    const { html, mixed, plain, svg } = batches;
    expect(mixed.exitCode).toBe(3);
    expect(mixed.stderr).toContain("bad.pdf");

    const log = Result.getOrThrow(
      decodeLenientResult("cli.batch.sarif", sarifSchema)(mixed.stdout)
    );

    expect(log.version).toBe("2.1.0");
    expect(log.runs).toHaveLength(1);

    const uris = log.runs.flatMap((run) =>
      run.results.flatMap((result) =>
        result.locations.map((location) =>
          decodeURIComponent(location.physicalLocation.artifactLocation.uri)
        )
      )
    );

    expect([...new Set(uris)]).toEqual([svg, plain, html]);
  });

  test("emits a failed SARIF invocation for a lone rejected input", () => {
    const { exitCode, stdout, stderr } = batches.singleFailure;
    expect(exitCode).toBe(3);
    const json = Schema.fromJsonString(Schema.Unknown);
    const log = Result.getOrThrow(decodeLenientResult("sarif", json)(stdout));
    const toolExecutionNotifications = [{ message: { text: stderr.trim() } }];

    const invocations = [
      { executionSuccessful: false, toolExecutionNotifications },
    ];

    expect(log).toMatchObject({ runs: [{ invocations, results: [] }] });
  });

  test("reports each input error, keeps later failures and gives exit 3 precedence over 1", () => {
    const { mixedFailure, plain, truncated } = batches;
    expect(mixedFailure.exitCode).toBe(3);
    expect(mixedFailure.stderr).toContain("missing.html: Could not read");
    expect(mixedFailure.stderr).toContain(
      "bad.csv: Unsupported file extension"
    );
    expect(mixedFailure.stderr).toContain("malformed.json");
    expect(mixedFailure.stderr).not.toContain("<launching>");
    expect(diagnosticUris(mixedFailure)).toEqual([plain, truncated]);
  });

  test("rejects unknown extensions before reading files or launching Chrome", () => {
    expect(batches.unsupported.exitCode).toBe(3);
    expect(diagnosticUris(batches.unsupported)).toEqual([]);

    for (const file of unknownFiles) {
      expect(batches.unsupported.stderr).toContain(
        `${file}: Unsupported file extension`
      );
    }

    expect(batches.unsupported.stderr).not.toContain("<launching>");
  });
});

describe("xvx check standard input", () => {
  test("rejects files and stdin without an SVG element before Chrome launches", () => {
    for (const run of streams.invalidSvgs) {
      expect(run.exitCode).toBe(3);
      expect(run.stdout).toBe("");
      expect(run.stderr).toContain(
        "SVG input does not contain an <svg> element."
      );
      expect(run.stderr).not.toContain("<launching>");
    }
  });

  test("accepts exactly 16 MiB of JSON, clean HTML and SVG with an XML prolog", () => {
    for (const run of [
      streams.validSpec,
      streams.validSvg,
      streams.validHtml,
    ]) {
      expect(run.exitCode).toBe(0);
      expect(diagnosticUris(run)).toEqual([]);
    }
  });

  test("reports default and explicit stdin URIs and skips Chrome for specifications", () => {
    const cases: [CliRun, string][] = [
      [streams.spec, "stdin.vl.json"],
      [streams.html, "stdin.html"],
      [streams.svg, "stdin.svg"],
      [streams.namedSpec, "spec.input"],
    ];

    for (const [run, uri] of cases) {
      expect(run.exitCode).toBe(1);
      expect(diagnosticUris(run)).toEqual([uri]);
    }

    expect(streams.spec.stderr).not.toContain("<launching>");
    expect(streams.namedSpec.stderr).not.toContain("<launching>");
  });

  test("validates all stdin options before processing any inputs", () => {
    for (const run of streams.usage) {
      expect(run.exitCode).toBe(2);
      expect(run.stdout).toBe("");
      expect(run.stderr.length).toBeGreaterThan(0);
      expect(run.stderr).not.toContain("Unsupported file extension");
    }
  });

  test("rejects the first byte over 16 MiB without waiting for EOF", () => {
    expect(streams.oversized.exitCode).toBe(3);
    expect(streams.oversized.stderr).toContain("16 MiB");
    expect(streams.oversized.stderr).not.toContain("<launching>");
    expect(streams.oversized.stdout).toBe("");
  });

  test("rejects invalid and truncated UTF-8 before rendering", () => {
    for (const run of [streams.invalid, streams.incomplete]) {
      expect(run.exitCode).toBe(3);
      expect(run.stderr).toContain("not valid UTF-8");
      expect(run.stderr).not.toContain("<launching>");
      expect(run.stdout).toBe("");
    }
  });
});
