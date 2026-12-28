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

const sarifEnvelopeSchema = Schema.fromJsonString(
  Schema.Struct({ version: Schema.String })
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

const runCli = async (args: readonly string[]) => {
  const child = Bun.spawn(["bun", cliEntry, ...args], {
    cwd: REPOSITORY,
    stderr: "pipe",
    stdout: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);

  return { exitCode, stderr, stdout } satisfies CliRun;
};

beforeAll(async () => {
  cliEntry = (await Bun.file(BUNDLED_ENTRY).exists())
    ? BUNDLED_ENTRY
    : SOURCE_ENTRY;
  fixtureDir = await mkdtemp(path.join(tmpdir(), "xvx-cli-"));

  await Promise.all([
    Bun.write(
      path.join(fixtureDir, "clean.vl.json"),
      JSON.stringify({
        data: {
          values: [
            { a: "A", b: 10 },
            { a: "B", b: 20 },
          ],
        },
        encoding: {
          x: { field: "a", type: "nominal" },
          y: { field: "b", type: "quantitative" },
        },
        mark: "bar",
      })
    ),
    Bun.write(
      path.join(fixtureDir, "truncated.vl.json"),
      JSON.stringify({
        data: {
          values: [
            { a: "A", b: 35 },
            { a: "B", b: 39.6 },
          ],
        },
        encoding: {
          x: { field: "a", type: "nominal" },
          y: { field: "b", scale: { domain: [34, 40] }, type: "quantitative" },
        },
        mark: "bar",
      })
    ),
    Bun.write(path.join(fixtureDir, "malformed.json"), "{ invalid json"),
    Bun.write(
      path.join(fixtureDir, "clean.svg"),
      '<svg width="200" height="80" role="img" aria-label="Clean SVG"><text x="10" y="30" fill="#111111" font-size="14">Jan</text></svg>'
    ),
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
}, 30_000);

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
        decodeLenientResult("cli.sarif", sarifEnvelopeSchema)(specRes.stdout)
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
    expect(badJson.exitCode).toBe(3);
  });
});
