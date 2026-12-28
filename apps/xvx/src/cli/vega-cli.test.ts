import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { decodeLenientResult, diagnosticSchema } from "@xvx/core";
import { Result, Schema } from "effect";

const bundled = path.join(import.meta.dir, "../../dist/index.js");
const source = path.join(import.meta.dir, "../index.ts");
const diagnosticsSchema = Schema.fromJsonString(Schema.Array(diagnosticSchema));
const VEGA = "https://vega.github.io/schema/vega/v6.json";
const LITE = "https://vega.github.io/schema/vega-lite/v6.json";
const BASELINE = "chart/bar-zero-baseline";

const vegaSpec = (domain: readonly number[], $schema?: string) =>
  JSON.stringify({
    $schema,
    data: [{ name: "table", values: [{ value: 35 }, { value: 39 }] }],
    marks: [
      {
        encode: {
          enter: {
            y: { field: "value", scale: "size" },
            y2: { scale: "size", value: 0 },
          },
        },
        from: { data: "table" },
        type: "rect",
      },
    ],
    scales: [
      { domain, name: "size", range: "height", type: "linear", zero: false },
    ],
  });

const liteSpec = ($schema?: string) =>
  JSON.stringify({
    $schema,
    data: { values: [{ a: "A", b: 35 }] },
    encoding: {
      x: { field: "a", type: "nominal" },
      y: { field: "b", scale: { domain: [34, 40] }, type: "quantitative" },
    },
    mark: "bar",
  });

const truncated = [34, 40];

const files = {
  "clean.VG.JSON": vegaSpec([0, 40]),
  "lite.json": liteSpec(LITE),
  "mislabeled.vg.json": liteSpec(LITE),
  "mislabeled.vl.json": vegaSpec(truncated, VEGA),
  "plain-lite.json": liteSpec(),
  "plain-vega.json": vegaSpec(truncated),
  "raw.json": vegaSpec(truncated, VEGA),
  "raw.vg.json": vegaSpec(truncated),
};

let directory = "";

const check = async (args: readonly string[], stdin = "") => {
  const entry = (await Bun.file(bundled).exists()) ? bundled : source;

  const child = Bun.spawn(
    ["bun", entry, "check", ...args, "--format", "json"],
    {
      cwd: directory,
      env: { ...process.env, DEBUG: "pw:browser" },
      stderr: "pipe",
      stdin: Buffer.from(stdin),
      stdout: "pipe",
      timeout: 15_000,
    }
  );

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);

  return { exitCode, stderr, stdout };
};

type CliRun = Awaited<ReturnType<typeof check>>;

let batch: CliRun;
let clean: CliRun;
let mislabeled: CliRun;
let piped: CliRun;
let pipedLite: CliRun;
let unknown: CliRun;

const summarize = (run: CliRun) =>
  Result.getOrThrow(
    decodeLenientResult("cli.vega", diagnosticsSchema)(run.stdout)
  ).map(({ location, ruleId }) => `${location.uri} ${ruleId}`);

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "xvx-vega-cli-"));
  await Promise.all(
    Object.entries(files).map(
      async ([name, content]) =>
        await Bun.write(path.join(directory, name), content)
    )
  );
  [batch, clean, mislabeled, piped, pipedLite, unknown] = await Promise.all([
    check(["raw.vg.json", "raw.json", "lite.json", "plain-lite.json"]),
    check(["clean.VG.JSON"]),
    check(["mislabeled.vg.json", "mislabeled.vl.json", "plain-vega.json"]),
    check(["-", "--input-format", "vg.json"], vegaSpec(truncated)),
    check(["-", "--input-format", "vg.json"], liteSpec(LITE)),
    check(["chart.vega"]),
  ]);
}, 30_000);

afterAll(async () => {
  if (directory.length > 0) {
    await rm(directory, { force: true, recursive: true });
  }
});

describe("xvx check raw Vega", () => {
  test("routes .vg.json by extension and .json by its schema, defaulting to Vega-Lite", () => {
    expect(batch.exitCode).toBe(1);
    expect(summarize(batch)).toEqual([
      `raw.vg.json ${BASELINE}`,
      `raw.json ${BASELINE}`,
      `lite.json ${BASELINE}`,
      `plain-lite.json ${BASELINE}`,
    ]);
    expect(batch.stderr).not.toContain("<launching>");
    expect(clean.exitCode).toBe(0);
    expect(summarize(clean)).toEqual([]);
  });

  test("trusts explicit extensions over content and never guesses schema-less raw Vega", () => {
    expect(mislabeled.exitCode).toBe(3);
    expect(summarize(mislabeled)).toEqual([]);

    for (const name of [
      "mislabeled.vg.json",
      "mislabeled.vl.json",
      "plain-vega.json",
    ]) {
      expect(mislabeled.stderr).toContain(`${name}: Spec lint failed`);
    }
  });

  test("reads raw Vega from standard input and rejects Vega-Lite there", () => {
    expect(piped.exitCode).toBe(1);
    expect(summarize(piped)).toEqual([`stdin.vg.json ${BASELINE}`]);
    expect(piped.stderr).not.toContain("<launching>");
    expect(pipedLite.exitCode).toBe(3);
    expect(pipedLite.stdout).toBe("");
  });

  test("lists every supported extension when one is unknown", () => {
    expect(unknown.exitCode).toBe(3);
    expect(unknown.stderr).toContain(
      "Expected .vl.json, .vg.json, .json, .ipynb, .html, .htm or .svg."
    );
  });
});
