import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { decodeLenientResult, diagnosticSchema } from "@xvx/core";
import { Result, Schema } from "effect";

const bundled = path.join(import.meta.dir, "../../dist/index.js");
const source = path.join(import.meta.dir, "../index.ts");
const diagnostics = Schema.fromJsonString(Schema.Array(diagnosticSchema));

const sarifFailuresSchema = Schema.fromJsonString(
  Schema.Struct({
    runs: Schema.Array(
      Schema.Struct({
        invocations: Schema.Array(
          Schema.Struct({
            executionSuccessful: Schema.Boolean,
            toolExecutionNotifications: Schema.Array(
              Schema.Struct({
                level: Schema.String,
                message: Schema.Struct({ text: Schema.String }),
              })
            ),
          })
        ),
        results: Schema.Array(Schema.Struct({ ruleId: Schema.String })),
      })
    ),
  })
);

let fixtureDir = "";
let stdout: string;
let stderr: string;
let exitCode: number;
let sarifStdout: string;
let sarifStderr: string;
let sarifExitCode: number;
let singleSarifStdout: string;
let singleSarifExitCode: number;
let literalFragmentSarif: string;

beforeAll(async () => {
  fixtureDir = await mkdtemp(path.join(tmpdir(), "xvx-cli-errors-"));
  await using directory = await open(fixtureDir, "r");
  const data = { values: [{ a: "A", b: 35 }] };

  const truncated = {
    data,
    encoding: {
      x: { field: "a", type: "nominal" },
      y: { field: "b", scale: { domain: [34, 40] }, type: "quantitative" },
    },
    mark: "bar",
  };

  const broken = {
    data,
    mark: "point",
    transform: [{ as: "invalid", calculate: "(" }],
  };

  await Promise.all([
    Bun.write(
      path.join(fixtureDir, "truncated.vl.json"),
      JSON.stringify(truncated)
    ),
    Bun.write(path.join(fixtureDir, "broken.json"), JSON.stringify(broken)),
    Bun.write(
      path.join(fixtureDir, "invalid.json"),
      JSON.stringify({ title: "private input" })
    ),
    Bun.write(
      path.join(fixtureDir, "predicate.vl.json"),
      JSON.stringify({
        data,
        mark: "point",
        transform: [{ filter: { field: "private input" } }],
      })
    ),
  ]);

  const entry = (await Bun.file(bundled).exists()) ? bundled : source;

  const child = Bun.spawn(
    [
      "bun",
      entry,
      "check",
      "truncated.vl.json",
      "-",
      "missing.json",
      "broken.json",
      "invalid.json",
      "--input-format",
      "svg",
      "--format",
      "json",
    ],
    {
      cwd: fixtureDir,
      stderr: "pipe",
      stdin: directory.fd,
      stdout: "pipe",
      timeout: 15_000,
    }
  );

  const sarifChild = Bun.spawn(
    [
      "bun",
      entry,
      "check",
      "broken.json",
      "missing.json",
      "predicate.vl.json",
      "invalid.json",
      "--format",
      "sarif",
    ],
    {
      cwd: fixtureDir,
      stderr: "pipe",
      stdout: "pipe",
      timeout: 15_000,
    }
  );

  const singleSarifChild = Bun.spawn(
    ["bun", entry, "check", "broken.json", "--format", "sarif"],
    {
      cwd: fixtureDir,
      stderr: "pipe",
      stdout: "pipe",
      timeout: 15_000,
    }
  );

  const literalFragmentChild = Bun.spawn(
    [
      "bun",
      entry,
      "check",
      "-",
      "--input-format",
      "vl.json",
      "--stdin-filename",
      "draft#cell=0&output=5",
      "--format",
      "sarif",
    ],
    {
      cwd: fixtureDir,
      stderr: "pipe",
      stdin: new Blob([JSON.stringify(truncated)]),
      stdout: "pipe",
      timeout: 15_000,
    }
  );

  [
    stdout,
    stderr,
    exitCode,
    sarifStdout,
    sarifStderr,
    sarifExitCode,
    singleSarifStdout,
    singleSarifExitCode,
    literalFragmentSarif,
  ] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
    new Response(sarifChild.stdout).text(),
    new Response(sarifChild.stderr).text(),
    sarifChild.exited,
    new Response(singleSarifChild.stdout).text(),
    singleSarifChild.exited,
    new Response(literalFragmentChild.stdout).text(),
  ]);
}, 30_000);

afterAll(async () => {
  if (fixtureDir.length > 0) {
    await rm(fixtureDir, { force: true, recursive: true });
  }
});

describe("xvx check input failures", () => {
  test("keeps earlier lint diagnostics when stdin is a directory", () => {
    expect(exitCode).toBe(3);
    expect(stderr).toContain(
      "stdin.svg: Could not read standard input. EISDIR"
    );

    const items = Result.getOrThrow(
      decodeLenientResult("cli.errors", diagnostics)(stdout)
    );

    const baseline = items.find(
      (item) => item.ruleId === "chart/bar-zero-baseline"
    );

    expect(baseline?.location.uri).toBe("truncated.vl.json");
  });

  test("reports file and compiler causes after a stdin failure without stack traces", () => {
    expect(stderr).toContain(
      "missing.json: Could not read figure input. ENOENT"
    );
    expect(stderr).toContain(
      "broken.json: Spec lint failed during compile: Unexpected end of input"
    );
    expect(stderr.trim().split("\n")).toHaveLength(4);
  });

  test("omits the original input from Vega-Lite invalid specification errors", () => {
    const failure =
      "invalid.json: Spec lint failed during compile: Invalid specification. Expected a mark or composition.";

    expect(stderr).toContain(failure);
    expect(sarifStderr).toContain(failure);
    expect(sarifStdout).toContain(failure);
    expect(stderr).not.toContain("private input");
  });

  test("records failed inputs in SARIF invocations", () => {
    expect(sarifExitCode).toBe(3);

    const log = Result.getOrThrow(
      decodeLenientResult("cli.sarif.errors", sarifFailuresSchema)(sarifStdout)
    );

    const invocation = log.runs[0]?.invocations[0];
    expect(invocation?.executionSuccessful).toBe(false);
    expect(invocation?.toolExecutionNotifications).toHaveLength(4);
    expect(
      invocation?.toolExecutionNotifications.some((item) =>
        item.message.text.includes("missing.json")
      )
    ).toBe(true);
  });

  test("omits rejected field predicates from stderr and SARIF invocations", () => {
    const failure =
      "predicate.vl.json: Spec lint failed during compile: Invalid field predicate";

    expect(sarifStderr).toContain(failure);
    expect(sarifStdout).toContain(failure);
    expect(sarifStderr).not.toContain("private input");
    expect(sarifStdout).not.toContain("private input");
  });

  test("emits a SARIF failure log for a single rejected spec and percent-encodes literal #cell stdin filenames", () => {
    expect(singleSarifExitCode).toBe(3);

    const singleLog = Result.getOrThrow(
      decodeLenientResult(
        "cli.sarif.single",
        sarifFailuresSchema
      )(singleSarifStdout)
    );

    expect(singleLog.runs[0]?.invocations[0]?.executionSuccessful).toBe(false);
    expect(
      singleLog.runs[0]?.invocations[0]?.toolExecutionNotifications
    ).toHaveLength(1);
    expect(literalFragmentSarif).toContain("draft%23cell%3D0%26output%3D5");
    expect(literalFragmentSarif).not.toContain('"draft#cell=0&output=5"');
  });
});
