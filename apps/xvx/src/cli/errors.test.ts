import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { decodeLenientResult, diagnosticSchema } from "@xvx/core";
import { Result, Schema } from "effect";

const bundled = path.join(import.meta.dir, "../../dist/index.js");
const source = path.join(import.meta.dir, "../index.ts");
const diagnostics = Schema.fromJsonString(Schema.Array(diagnosticSchema));

let fixtureDir = "";
let stdout: string;
let stderr: string;
let exitCode: number;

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

  [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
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
    expect(stderr).toContain(
      "invalid.json: Spec lint failed during compile: Invalid specification"
    );
    expect(stderr).not.toContain("private input");
  });
});
