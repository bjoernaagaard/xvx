import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { decodeLenientResult, diagnosticSchema } from "@xvx/core";
import { Result, Schema } from "effect";

const bundled = path.join(import.meta.dir, "../../dist/index.js");
const source = path.join(import.meta.dir, "../index.ts");
const diagnosticsSchema = Schema.fromJsonString(Schema.Array(diagnosticSchema));

const sarifSchema = Schema.fromJsonString(
  Schema.Struct({
    runs: Schema.Array(
      Schema.Struct({
        invocations: Schema.optional(
          Schema.Array(
            Schema.Struct({
              toolExecutionNotifications: Schema.Array(
                Schema.Struct({
                  message: Schema.Struct({ text: Schema.String }),
                })
              ),
            })
          )
        ),
        results: Schema.Array(
          Schema.Struct({
            locations: Schema.Array(
              Schema.Struct({
                physicalLocation: Schema.Struct({
                  artifactLocation: Schema.Struct({ uri: Schema.String }),
                }),
              })
            ),
            ruleId: Schema.String,
          })
        ),
      })
    ),
  })
);

const BASELINE = "chart/bar-zero-baseline";
const CONTRAST = "perception/svg-text-contrast";
const RASTER = "render/uninspectable-figure";
const LAUNCH = "<launching>";
const SECRET = "PRIVATE_NOTEBOOK_TEXT";
const LITE_V5 = "application/vnd.vegalite.v5+json";
const LITE_V6 = "application/vnd.vegalite.v6+json";
const LITE_V10 = "application/vnd.vegalite.v10+json";
const ALTAIR_V6 = "application/vnd.vegalite.v6.json";
const VEGA_V5 = "application/vnd.vega.v5+json";
const VEGA_V6 = "application/vnd.vega.v6+json";

const lite = (domain: readonly number[]) => ({
  data: { values: [{ a: "A", b: 35 }] },
  encoding: {
    x: { field: "a", type: "nominal" },
    y: { field: "b", scale: { domain }, type: "quantitative" },
  },
  mark: "bar",
});

const vega = (domain: readonly number[]) => ({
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

const TRUNCATED = [34, 40];
const COMPLETE = [0, 40];

const svg = (fill: string) =>
  `<svg role="img" aria-label="Chart" width="200" height="40"><text x="10" y="20" fill="${fill}" font-size="14">Jan</text></svg>`;

const PALE = svg("#eeeeee");
const DARK = svg("#111111");

const NUMERIC_TABLE =
  "<table>\n<tr><th>n</th></tr>\n<tr><td>35.0</td></tr></table>";

const toLines = (text: string) => text.split(/(?<=\n)/u);

const display = (data: Schema.JsonObject) => ({
  data,
  metadata: {},
  output_type: "display_data",
});

const code = (...outputs: readonly Schema.JsonObject[]) => ({
  cell_type: "code",
  execution_count: null,
  metadata: {},
  outputs,
  source: [`raise SystemExit("${SECRET}")`],
});

const markdown = {
  attachments: { "image.png": { "image/png": "AA==" } },
  cell_type: "markdown",
  metadata: {},
  source: PALE,
};

const notebook = (...cells: readonly Schema.JsonObject[]) =>
  JSON.stringify({ cells, metadata: {}, nbformat: 4, nbformat_minor: 5 });

const png = { "image/png": "AA==", "text/plain": ["<Figure>"] };

const repeat = (length: number, item: Schema.JsonObject) =>
  Array.from({ length }, () => item);

const SPACED = "my dir/chart#1.ipynb";

const files = {
  "badcell.ipynb": notebook({ cell_type: SECRET, outputs: [SECRET] }),
  "payload-over.ipynb": notebook(
    code(display({ [LITE_V6]: { [SECRET]: "x".repeat(8 * 1024 * 1024) } }))
  ),
  "cells-limit.ipynb": notebook(...repeat(10_000, markdown)),
  "cells-over.ipynb": notebook(...repeat(10_001, markdown)),
  "chart.vg.json": JSON.stringify(vega(TRUNCATED)),
  "figure.svg": PALE,
  "leak.ipynb": notebook(
    code(
      ...[
        { field: SECRET },
        { equal: { month: SECRET }, field: "a" },
        { equal: { quarter: SECRET }, field: "a" },
      ].map((filter) =>
        display({ [LITE_V6]: { mark: "point", transform: [{ filter }] } })
      ),
      display({
        [LITE_V6]: {
          mark: "point",
          params: [{ name: SECRET, value: 1 }],
          transform: [{ from: { key: "a", param: SECRET }, lookup: "a" }],
        },
      }),
      display({ [LITE_V6]: { title: SECRET } })
    )
  ),
  "malformed-output.ipynb": notebook(
    code(
      display({ [LITE_V6]: lite(TRUNCATED) }),
      { data: null, output_type: "display_data" },
      display(png),
      { data: [SECRET], output_type: "execute_result" },
      { data: SECRET, output_type: "display_data" },
      { output_type: SECRET }
    ),
    code(display(png))
  ),
  "nooutputs.ipynb": notebook({ cell_type: "code", source: SECRET }),
  "outputs-limit.ipynb": notebook(code(...repeat(200, display(png)))),
  "outputs-over.ipynb": notebook(code(...repeat(201, display(png)))),
  "outputs-eager.ipynb": notebook(
    code(...repeat(201, display(png)), { data: null, output_type: SECRET }),
    { cell_type: SECRET }
  ),
  "partial.ipynb": notebook(
    code(
      display({ [LITE_V6]: lite(TRUNCATED) }),
      display({ [VEGA_V6]: { marks: SECRET } }),
      display({ "image/svg+xml": [SECRET, 5], ...png }),
      display({ "image/svg+xml": "no figure", "text/html": NUMERIC_TABLE }),
      display({ [VEGA_V6]: vega(TRUNCATED) })
    )
  ),
  "silent.ipynb": notebook(
    code(
      display({ "text/plain": ["42"] }),
      display({ "application/json": { mark: "bar" }, "text/latex": "$x$" }),
      display({})
    )
  ),
  "specs.ipynb": notebook(
    markdown,
    code(
      { name: "stdout", output_type: "stream", text: [PALE] },
      {
        ...display({
          [LITE_V5]: lite(COMPLETE),
          [LITE_V10]: lite(TRUNCATED),
          [LITE_V6]: lite(COMPLETE),
          [VEGA_V6]: vega(COMPLETE),
          "image/svg+xml": PALE,
          "text/html": NUMERIC_TABLE,
        }),
        execution_count: 1,
        output_type: "execute_result",
      },
      { ename: "E", evalue: PALE, output_type: "error", traceback: [PALE] }
    ),
    { cell_type: "raw", metadata: {}, source: PALE },
    code(
      display({
        "image/png": "AA==",
        "image/svg+xml": PALE,
        "text/html": NUMERIC_TABLE,
        [VEGA_V5]: vega(COMPLETE),
        [VEGA_V6]: toLines(JSON.stringify(vega(TRUNCATED), null, 1)),
      }),
      display({ [LITE_V5]: JSON.stringify(lite(TRUNCATED)) }),
      display({ [ALTAIR_V6]: lite(TRUNCATED) }),
      display({ [LITE_V6]: lite(COMPLETE), "image/svg+xml": PALE, ...png }),
      display(png),
      display({ "text/plain": "1" })
    )
  ),
  "truncated.ipynb": `{"nbformat":4,"cells":["${SECRET}"`,
  "v3.ipynb": JSON.stringify({ nbformat: 3, worksheets: [SECRET] }),
  [SPACED]: notebook(
    code(
      display({ "image/svg+xml": toLines(`<?xml version="1.0"?>\n${PALE}`) }),
      display({ "image/svg+xml": DARK, "text/html": NUMERIC_TABLE, ...png })
    ),
    code(
      display({ "text/html": toLines(NUMERIC_TABLE), ...png }),
      display({ "text/html": "<b>bold</b>" }),
      display(png)
    )
  ),
};

let directory = "";

const run = async (
  args: readonly string[],
  format: "json" | "sarif" | "text" = "json",
  stdin = ""
) => {
  const entry = (await Bun.file(bundled).exists()) ? bundled : source;

  const child = Bun.spawn(
    ["bun", entry, "check", ...args, "--format", format],
    {
      cwd: directory,
      env: { ...process.env, DEBUG: "pw:browser" },
      stderr: "pipe",
      stdin: Buffer.from(stdin),
      stdout: "pipe",
      timeout: 25_000,
    }
  );

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);

  return { exitCode, stderr: Bun.stripANSI(stderr), stdout };
};

type CliRun = Awaited<ReturnType<typeof run>>;

const parse = (result: CliRun) =>
  Result.getOrThrow(
    decodeLenientResult("cli.notebook", diagnosticsSchema)(result.stdout)
  );

const summarize = (result: CliRun) =>
  parse(result).map(({ location, ruleId }) => `${location.uri} ${ruleId}`);

const parseSarif = (result: CliRun) =>
  Result.getOrThrow(
    decodeLenientResult("cli.notebook.sarif", sarifSchema)(result.stdout)
  ).runs[0];

const readUris = (result: CliRun) =>
  parseSarif(result)?.results.flatMap(({ locations, ruleId }) =>
    locations.map(
      ({ physicalLocation }) =>
        `${physicalLocation.artifactLocation.uri} ${ruleId}`
    )
  );

const readFailures = (result: CliRun) =>
  parseSarif(result)?.invocations?.flatMap((item) =>
    item.toolExecutionNotifications.map(({ message }) => message.text)
  );

const INVALID = [
  "badcell.ipynb",
  "nooutputs.ipynb",
  "truncated.ipynb",
  "v3.ipynb",
];

let atLimit: CliRun;
let invalid: CliRun;
let leak: CliRun;
let malformedOutput: CliRun;
let mixed: CliRun;
let outputLimit: CliRun;
let overLimit: CliRun;
let oversizedStdin: CliRun;
let partial: CliRun;
let piped: CliRun;
let silent: CliRun;
let specs: CliRun;
let text: CliRun;

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "xvx-notebook-"));
  const oversized = notebook(markdown).padEnd(16 * 1024 * 1024 + 1);

  await Promise.all([
    ...Object.entries(files).map(
      async ([name, content]) =>
        await Bun.write(path.join(directory, name), content)
    ),
    Bun.write(path.join(directory, "oversized.ipynb"), oversized),
  ]);

  [
    atLimit,
    invalid,
    leak,
    malformedOutput,
    outputLimit,
    overLimit,
    oversizedStdin,
    partial,
    piped,
    silent,
    specs,
    text,
  ] = await Promise.all([
    run(["cells-limit.ipynb"]),
    run(INVALID),
    run(["leak.ipynb"], "sarif"),
    run(["malformed-output.ipynb"], "sarif"),
    run(["outputs-limit.ipynb"]),
    run([
      "oversized.ipynb",
      "cells-over.ipynb",
      "outputs-over.ipynb",
      "outputs-eager.ipynb",
      "payload-over.ipynb",
    ]),
    run(["-", "--input-format", "ipynb"], "json", oversized),
    run(["partial.ipynb"], "sarif"),
    run(
      ["-", "--input-format", "ipynb", "--stdin-filename", "piped.ipynb"],
      "json",
      files["specs.ipynb"]
    ),
    run(["silent.ipynb"]),
    run(["specs.ipynb"]),
    run(["specs.ipynb"], "text"),
  ]);

  mixed = await run([SPACED, "chart.vg.json", "figure.svg"], "sarif");
}, 45_000);

afterAll(async () => {
  if (directory.length > 0) {
    await rm(directory, { force: true, recursive: true });
  }
});

describe("xvx check Jupyter notebooks", () => {
  test("prefers Vega-Lite, then Vega, and the newest major version without launching Chrome", () => {
    expect(specs.exitCode).toBe(1);
    expect(summarize(specs)).toEqual([
      `specs.ipynb#cell=1&output=1 ${BASELINE}`,
      `specs.ipynb#cell=3&output=0 ${BASELINE}`,
      `specs.ipynb#cell=3&output=1 ${BASELINE}`,
      `specs.ipynb#cell=3&output=2 ${BASELINE}`,
      `specs.ipynb#cell=3&output=4 ${RASTER}`,
    ]);
    expect(specs.stderr).not.toContain(LAUNCH);
    expect(parse(specs).at(-1)).toMatchObject({
      outcome: "cantTell",
      severity: "note",
    });
  });

  test("omits payload line numbers, which do not exist in the notebook file", () => {
    for (const { location } of parse(specs)) {
      expect(location).not.toHaveProperty("line");
      expect(location).not.toHaveProperty("column");
    }

    expect(text.stdout).toContain("(specs.ipynb#cell=3&output=4)");
    expect(text.stdout).not.toMatch(/output=\d+:\d+/u);
  });

  test("stays silent for outputs without a figure", () => {
    expect(silent.exitCode).toBe(0);
    expect(summarize(silent)).toEqual([]);
    expect(silent.stderr).not.toContain(LAUNCH);
  });

  test("reads a notebook from standard input", () => {
    expect(piped.exitCode).toBe(1);
    expect(summarize(piped)).toEqual(
      summarize(specs).map((item) => item.replace("specs", "piped"))
    );
    expect(piped.stderr).not.toContain(LAUNCH);
  });

  test("shares one Chrome session across a mixed batch and keeps SARIF fragments", () => {
    const uri = "my%20dir/chart%231.ipynb#cell=";
    expect(mixed.exitCode).toBe(1);
    expect(mixed.stderr.split(LAUNCH)).toHaveLength(2);
    expect(readUris(mixed)).toEqual([
      `${uri}0&output=0 ${CONTRAST}`,
      `${uri}1&output=0 table/numeric-right-align`,
      `${uri}1&output=0 table/tabular-nums`,
      `${uri}1&output=2 ${RASTER}`,
      `chart.vg.json ${BASELINE}`,
      `figure.svg ${CONTRAST}`,
    ]);
    expect(parseSarif(mixed)?.invocations).toBeUndefined();
  });

  test("keeps diagnostics from valid outputs when others fail", () => {
    expect(partial.exitCode).toBe(3);
    expect(readUris(partial)).toEqual([
      `partial.ipynb#cell=0&output=0 ${BASELINE}`,
      `partial.ipynb#cell=0&output=4 ${BASELINE}`,
    ]);

    const failures = readFailures(partial);

    expect(failures).toEqual([
      expect.stringContaining("partial.ipynb#cell=0&output=1: Spec lint"),
      "partial.ipynb#cell=0&output=2: Notebook output has an invalid MIME value.",
      "partial.ipynb#cell=0&output=3: SVG input does not contain an <svg> element.",
    ]);
    expect(partial.stderr.trim().split("\n")).toEqual(failures ?? []);
    expect(partial.stderr).not.toContain(SECRET);
  });

  test("reports a malformed output on its own and keeps its neighbors", () => {
    expect(malformedOutput.exitCode).toBe(3);
    expect(readUris(malformedOutput)).toEqual([
      `malformed-output.ipynb#cell=0&output=0 ${BASELINE}`,
      `malformed-output.ipynb#cell=0&output=2 ${RASTER}`,
      `malformed-output.ipynb#cell=1&output=0 ${RASTER}`,
    ]);

    const failures = [1, 3, 4, 5].map(
      (output) =>
        `malformed-output.ipynb#cell=0&output=${output}: Malformed notebook output. Expected a known output type and a MIME bundle.`
    );

    expect(readFailures(malformedOutput)).toEqual(failures);
    expect(malformedOutput.stderr.trim().split("\n")).toEqual(failures);
    expect(malformedOutput.stderr).not.toContain(LAUNCH);
  });

  test("never repeats rejected Vega-Lite content in stderr or SARIF", () => {
    expect(leak.exitCode).toBe(3);
    expect(leak.stdout).not.toContain(SECRET);
    expect(leak.stderr).not.toContain(SECRET);

    const prefix = "Spec lint failed during compile: ";

    const failures = [
      "Invalid field predicate",
      "Invalid month",
      "Invalid Vega-Lite input",
      "Invalid Vega-Lite input",
      "Invalid specification. Expected a mark or composition.",
    ].map(
      (reason, output) =>
        `leak.ipynb#cell=0&output=${output}: ${prefix}${reason}`
    );

    expect(readFailures(leak)).toEqual(failures);
    expect(leak.stderr.trim().split("\n")).toEqual(failures);
  });

  test("rejects malformed and non-v4 notebooks without echoing their content", () => {
    expect(invalid.exitCode).toBe(3);
    expect(summarize(invalid)).toEqual([]);

    for (const name of INVALID) {
      expect(invalid.stderr).toContain(`${name}: `);
    }

    expect(invalid.stderr).toContain("v3.ipynb: Unsupported Jupyter notebook");
    expect(invalid.stderr).not.toContain(SECRET);
    expect(invalid.stderr).not.toContain(LAUNCH);
  });

  test("accepts notebooks at the cell and output limits", () => {
    expect(atLimit.exitCode).toBe(0);
    expect(summarize(atLimit)).toEqual([]);
    expect(outputLimit.exitCode).toBe(0);
    expect(summarize(outputLimit)).toHaveLength(200);
  });

  test("rejects notebooks above the size, cell, output and payload limits", () => {
    expect(overLimit.exitCode).toBe(3);
    expect(summarize(overLimit)).toEqual([]);
    expect(overLimit.stderr.trim().split("\n")).toEqual([
      "oversized.ipynb: Jupyter notebook exceeds the 16 MiB limit.",
      "cells-over.ipynb: Jupyter notebook exceeds the 10000 cell limit.",
      "outputs-over.ipynb: Jupyter notebook exceeds the 200 figure output limit.",
      "outputs-eager.ipynb: Jupyter notebook exceeds the 200 figure output limit.",
      "payload-over.ipynb#cell=0&output=0: Notebook output exceeds the 8 MiB limit.",
    ]);
    expect(oversizedStdin.exitCode).toBe(3);
    expect(oversizedStdin.stderr).toContain(
      "stdin.ipynb: Standard input exceeds the 16 MiB limit."
    );
  });
});
