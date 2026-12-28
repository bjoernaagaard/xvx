import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cp, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { decodeLenientResult } from "@xvx/core";
import { Result, Schema } from "effect";

import { cleanPackageSources, packagePlants } from "./package-plants.ts";
import type { Plant } from "./package-plants.ts";

const REPOSITORY = path.join(import.meta.dir, "../../../..");
const HOOK_TIMEOUT_MS = 120_000;

const CONFIG_FILES = [
  "oxfmt.config.ts",
  "oxlint.config.ts",
  "oxlint.policy.ts",
  "package.json",
  "tsconfig.base.json",
  "tsconfig.json",
];

const WORKSPACES = [
  "apps/xvx",
  "packages/core",
  "packages/render",
  "packages/spec",
];

const TSGO = [
  "bunx",
  "--bun",
  "effect-tsgo",
  "tsc",
  "-b",
  "--force",
  "--pretty",
  "false",
];

const LINT_JSON = ["bun", "lint", "--deny-warnings", "-f", "json"];

const oxlintReportSchema = Schema.fromJsonString(
  Schema.Struct({
    diagnostics: Schema.Array(
      Schema.Struct({
        code: Schema.optional(Schema.String),
        filename: Schema.String,
        help: Schema.optional(Schema.String),
        message: Schema.String,
      })
    ),
  })
);

type OxlintDiagnostic = (typeof oxlintReportSchema.Type)["diagnostics"][number];

const tsgoPlants: readonly Plant[] = [
  {
    expected: "effect(floatingEffect)",
    file: "packages/spec/src/plants/floating.ts",
    source: `import { Effect } from "effect";

export const program = Effect.gen(function* program() {
  Effect.succeed(1);

  return yield* Effect.succeed(2);
});
`,
  },
  {
    expected: "effect(serviceNotAsClass)",
    file: "packages/spec/src/plants/service.ts",
    source: `import { Context } from "effect";

export const Greeting = Context.Service<{ readonly text: string }>(
  "xvx/Greeting"
);
`,
  },
  {
    expected: "effect(runEffectInsideEffect)",
    file: "packages/spec/src/plants/nested-run.ts",
    source: `import { Effect } from "effect";

export const program = Effect.gen(function* program() {
  const value = yield* Effect.succeed(1);

  return Effect.runSync(Effect.succeed(value));
});
`,
  },
  {
    expected: "effect(abortControllerInEffect)",
    file: "packages/spec/src/plants/abort-controller.ts",
    source: `import { Effect } from "effect";

export const program = Effect.gen(function* program() {
  const controller = new AbortController();

  return yield* Effect.succeed(controller.signal);
});
`,
  },
  {
    expected: "effect(extendsNativeError)",
    file: "packages/spec/src/plants/native-error.ts",
    source: `export class BadError extends Error {
  override readonly name = "BadError";
}
`,
  },
  {
    expected: "effect(globalDateInEffect)",
    file: "packages/spec/src/plants/date-in-effect.ts",
    source: `import { Effect } from "effect";

export const program = Effect.gen(function* program() {
  return yield* Effect.succeed(new Date().toISOString());
});
`,
  },
  {
    expected: "effect(schemaNumber)",
    file: "packages/spec/src/plants/schema-number.ts",
    source: `import { Schema } from "effect";

export const countSchema = Schema.Struct({ count: Schema.Number });
`,
  },
];

const boundaryPlants: readonly Plant[] = [
  {
    expected: "error TS2307",
    file: "packages/spec/src/plants/deep-import.ts",
    source: `export { value } from "@xvx/core/src/index.ts";
`,
  },
  {
    expected: "error TS6059",
    file: "packages/core/src/plants/upward.ts",
    source: `export { value } from "../../../spec/src/index.ts";
`,
  },
  {
    expected: "error TS6059",
    file: "packages/render/src/plants/same-layer.ts",
    source: `export { value } from "../../../spec/src/index.ts";
`,
  },
];

const runPromiseSource = `import { Effect } from "effect";

export const value = await Effect.runPromise(Effect.succeed(1));
`;

const runMainSource = `import { BunRuntime } from "@effect/platform-bun";
import { Effect } from "effect";

BunRuntime.runMain(Effect.void);
`;

const decodeSource = `import { Schema } from "effect";

export const decodeName = Schema.decodeUnknownEffect(Schema.String);
`;

const zodSource = `import { z } from "zod";

export const nameSchema = z.string();
`;

interface LintPlant extends Plant {
  readonly code?: string;
}

const lintPlants: readonly LintPlant[] = [
  {
    code: "eslint(no-restricted-properties)",
    expected: "'runPromise' is restricted",
    file: "packages/spec/src/plants/run-promise.ts",
    source: runPromiseSource,
  },
  {
    code: "eslint(no-restricted-properties)",
    expected: "'runMain' is restricted",
    file: "packages/spec/src/plants/run-main.ts",
    source: runMainSource,
  },
  {
    code: "eslint(no-restricted-properties)",
    expected: "'runMain' is restricted",
    file: "packages/core/src/testing/effect-test.ts",
    source: runMainSource,
  },
  {
    code: "eslint(no-restricted-properties)",
    expected: "'Bun.file' is restricted",
    file: "packages/core/src/schema/decode.ts",
    source: `export const handle = Bun.file("package.json");
`,
  },
  {
    code: "eslint(no-restricted-properties)",
    expected: "'decodeUnknownEffect' is restricted",
    file: "packages/spec/src/plants/decode.ts",
    source: decodeSource,
  },
  {
    code: "eslint(no-restricted-imports)",
    expected: "'zod' import",
    file: "packages/spec/src/plants/zod.ts",
    source: zodSource,
  },
  {
    code: "eslint(no-restricted-properties)",
    expected: "'Date.now' is restricted",
    file: "packages/spec/src/plants/clock.ts",
    source: `export const startedAt = Date.now();
`,
  },
  {
    code: "eslint(no-restricted-properties)",
    expected: "'AbortSignal.timeout' is restricted",
    file: "packages/spec/src/plants/timeout.ts",
    source: `export const signal = AbortSignal.timeout(1000);
`,
  },
  {
    code: "eslint(no-restricted-properties)",
    expected: "'JSON.parse' is restricted",
    file: "packages/spec/src/plants/json-parse.ts",
    source: `export const parse = (text: string) => JSON.parse(text);
`,
  },
  {
    code: "eslint(no-restricted-properties)",
    expected: "'Promise.all' is restricted",
    file: "packages/spec/src/plants/promise-all.ts",
    source: `export const both = async () =>
  await Promise.all([Promise.resolve(1), Promise.resolve(2)]);
`,
  },
  {
    code: "eslint(no-restricted-imports)",
    expected: "'node:timers/promises' import",
    file: "packages/spec/src/plants/node-timers.ts",
    source: `import { setImmediate } from "node:timers/promises";

export const tick = setImmediate;
`,
  },
  {
    code: "landmines(max-exports-per-module)",
    expected: "exports",
    file: "packages/spec/src/plants/too-many-exports.ts",
    source: Array.from(
      { length: 11 },
      (_, index) => `export const value${index} = ${index};`
    ).join("\n"),
  },
  {
    code: "landmines(no-prefix-cluster)",
    expected: "prefix",
    file: "packages/spec/src/plants/cluster/group-a.ts",
    source: `export const alpha = 1;
`,
  },
];

const clusterPeers: readonly Omit<Plant, "expected">[] = [
  {
    file: "packages/spec/src/plants/cluster/group-b.ts",
    source: `export const beta = 2;
`,
  },
  {
    file: "packages/spec/src/plants/cluster/group-c.ts",
    source: `export const gamma = 3;
`,
  },
];

const cleanSources: readonly Omit<Plant, "expected">[] = [
  ...cleanPackageSources,
  {
    file: "packages/spec/src/clean/greeting.ts",
    source: `import { Context, Effect, Layer } from "effect";

export class Greeting extends Context.Service<
  Greeting,
  { readonly greet: (name: string) => Effect.Effect<string> }
>()("xvx/clean/Greeting") {
  static readonly layer = Layer.succeed(
    Greeting,
    Greeting.of({ greet: (name) => Effect.succeed(\`Hello \${name}\`) })
  );
}
`,
  },
  { file: "apps/xvx/src/index.ts", source: runMainSource },
  {
    file: "packages/core/src/testing/effect-test.ts",
    source: runPromiseSource,
  },
  { file: "packages/core/src/schema/decode.ts", source: decodeSource },
];

const createdProjects: string[] = [];

const createProject = async (sources: readonly Omit<Plant, "expected">[]) => {
  const project = await mkdtemp(path.join(tmpdir(), "xvx-toolchain-"));
  createdProjects.push(project);

  const planted = new Set(sources.map(({ file }) => file));

  const placeholders = WORKSPACES.flatMap((workspace) => {
    const file = `${workspace}/src/index.ts`;

    return planted.has(file) ? [] : [file];
  });

  const installed = await readdir(path.join(REPOSITORY, "node_modules"));
  await cp(
    path.join(REPOSITORY, "node_modules/@xvx"),
    path.join(project, "node_modules/@xvx"),
    { recursive: true, verbatimSymlinks: true }
  );

  await Promise.all([
    ...installed.map(async (entry) => {
      if (entry !== "@xvx") {
        await symlink(
          path.join(REPOSITORY, "node_modules", entry),
          path.join(project, "node_modules", entry)
        );
      }
    }),
    ...placeholders.map(async (file) => {
      await Bun.write(path.join(project, file), "export const value = 1;\n");
    }),
    ...[
      ...CONFIG_FILES,
      ...WORKSPACES.flatMap((workspace) => [
        `${workspace}/package.json`,
        `${workspace}/tsconfig.json`,
      ]),
    ].map(async (file) => {
      await Bun.write(
        path.join(project, file),
        Bun.file(path.join(REPOSITORY, file))
      );
    }),
    ...sources.map(async ({ file, source }) => {
      await Bun.write(path.join(project, file), source);
    }),
  ]);

  return project;
};

const runIn = async (project: string, command: readonly string[]) => {
  const child = Bun.spawn([...command], {
    cwd: project,
    stderr: "pipe",
    stdout: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);

  return { exitCode, lines: `${stdout}${stderr}`.split("\n"), stdout };
};

const runLintJson = async (project: string) => {
  const run = await runIn(project, LINT_JSON);

  const report = Result.getOrThrow(
    decodeLenientResult("toolchain.oxlint", oxlintReportSchema)(run.stdout)
  );

  return { diagnostics: report.diagnostics, exitCode: run.exitCode };
};

type ToolRun = Awaited<ReturnType<typeof runIn>>;

type LintRun = Awaited<ReturnType<typeof runLintJson>>;

let cleanLint: LintRun;
let cleanTsgo: ToolRun;
let packageLint: LintRun;
let plantedLint: LintRun;
let plantedTsgo: ToolRun;

beforeAll(async () => {
  const [clean, linted, packages, checked] = await Promise.all([
    createProject(cleanSources),
    createProject([...lintPlants, ...clusterPeers]),
    createProject(packagePlants),
    createProject([...tsgoPlants, ...boundaryPlants]),
  ]);

  [cleanLint, cleanTsgo, plantedLint, packageLint, plantedTsgo] =
    await Promise.all([
      runLintJson(clean),
      runIn(clean, TSGO),
      runLintJson(linted),
      runLintJson(packages),
      runIn(checked, TSGO),
    ]);
}, HOOK_TIMEOUT_MS);

afterAll(async () => {
  await Promise.all(
    createdProjects.map(async (project) => {
      await rm(project, { force: true, recursive: true });
    })
  );
});

const reportsOn = ({ lines }: ToolRun, file: string) =>
  lines
    .filter(
      (line) => line.startsWith(`${file}:`) || line.startsWith(`${file}(`)
    )
    .join("\n");

const diagnosticsFor = (
  diagnostics: readonly OxlintDiagnostic[],
  file: string,
  code?: string
) =>
  diagnostics.filter(
    (entry) =>
      entry.filename === file && (code === undefined || entry.code === code)
  );

describe("effect-tsgo", () => {
  test.each([...tsgoPlants, ...boundaryPlants])(
    "rejects $file",
    ({ expected, file }) => {
      const report = reportsOn(plantedTsgo, file);

      expect(report).toContain("error TS");
      expect(report).toContain(expected);
    }
  );

  test("fails on the planted files and passes clean code", () => {
    expect(plantedTsgo.exitCode).toBe(2);
    expect(cleanTsgo.exitCode).toBe(0);
    expect(cleanTsgo.lines).toEqual([""]);
  });
});

describe("bun lint", () => {
  test.each(lintPlants)("rejects $file", ({ code, expected, file }) => {
    const matches = diagnosticsFor(plantedLint.diagnostics, file, code);

    const combined = matches
      .map((entry) => `${entry.message} ${entry.help ?? ""}`)
      .join("\n");

    expect(matches.length).toBeGreaterThan(0);
    expect(combined).toContain(expected);
  });

  test.each(packagePlants)(
    "keeps the packages apart in $file",
    ({ code, expected, file }) => {
      const matches = diagnosticsFor(packageLint.diagnostics, file, code);

      const combined = matches
        .map((entry) => `${entry.message} ${entry.help ?? ""}`)
        .join("\n");

      expect(matches.length).toBeGreaterThan(0);
      expect(combined).toContain(expected);
    }
  );

  test("fails on planted files and passes clean code", () => {
    expect(plantedLint.exitCode).toBe(1);
    expect(packageLint.exitCode).toBe(1);
    expect(cleanLint.exitCode).toBe(0);
    expect(cleanLint.diagnostics).toHaveLength(0);
  });
});
