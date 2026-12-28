export interface Plant {
  readonly expected: string;
  readonly file: string;
  readonly source: string;
}

export interface PackagePlant extends Plant {
  readonly code: string;
}

export interface TsgoPlant extends Plant {
  readonly severity?: "warning TS" | "error TS";
}

export const boundaryPlants: readonly TsgoPlant[] = [
  {
    expected: "effect(unstableApiUsage)",
    file: "apps/xvx/src/plants/terminal.ts",
    severity: "warning TS",
    source: `import { Terminal } from "effect/Terminal";

export const terminal = Terminal;
`,
  },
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

const importBan = (message: string) => ({
  code: "eslint(no-restricted-imports)",
  expected: message,
});

const syntaxBan = (message: string) => ({
  code: "eslint(no-restricted-syntax)",
  expected: message,
});

const propertyBan = (property: string) => ({
  code: "eslint(no-restricted-properties)",
  expected: `'${property}' is restricted`,
});

const GRAPH = importBan("The package layer graph does not allow this import.");

const RUNNER = importBan(
  "Return the Effect. Only a runtime edge file runs it."
);

const TESTING = importBan(
  "Only tests and testing folders import test helpers."
);

const EXTERNAL = importBan(
  "This package lists its external modules in oxlint.policy.ts."
);

const COMMAND = importBan(
  "Spawning subprocesses is restricted in production code."
);

const IMPORT_TYPE = syntaxBan(
  "Use import type, so that the lint can check it."
);

const IMPORT_PATH = syntaxBan(
  "Give import() a string literal, so that the lint can check it."
);

const REQUIRE = syntaxBan("Use import, so that the lint can check it.");

const PROTOTYPE = syntaxBan("Use the owner's public API.");

const TEXT_DECODER = syntaxBan("Use Channel.decodeText from effect.");

const RELATIVE = {
  code: "import(no-relative-packages)",
  expected: "Relative import",
};

const reexport = (name: string) => `export { value } from "${name}";
`;

const FORBIDDEN = {
  "apps/docs": ["render", "spec", "unlisted"],
  "apps/xvx": ["docs", "unlisted"],
  "packages/core": ["docs", "render", "spec", "unlisted"],
  "packages/render": ["docs", "spec", "unlisted"],
  "packages/spec": ["docs", "render", "unlisted"],
};

const graphPlants = Object.entries(FORBIDDEN).flatMap(([folder, targets]) =>
  targets.map((target) => ({
    ...GRAPH,
    file: `${folder}/src/plants/to-${target}.ts`,
    source: reexport(`@xvx/${target}`),
  }))
);

const formPlants: readonly PackagePlant[] = [
  {
    ...GRAPH,
    file: "packages/core/src/plants/static.ts",
    source: `import { value } from "@xvx/spec";

export const copy = value;
`,
  },
  {
    ...GRAPH,
    file: "packages/core/src/plants/type.ts",
    source: `import type { value } from "@xvx/spec";

export type Value = typeof value;
`,
  },
  {
    ...GRAPH,
    file: "packages/core/src/plants/dynamic.ts",
    source: `export const load = async () => await import("@xvx/spec");
`,
  },
  {
    ...IMPORT_TYPE,
    file: "packages/core/src/plants/import-type.ts",
    source: `export type Spec = typeof import("@xvx/spec");
`,
  },
  {
    ...IMPORT_PATH,
    file: "packages/core/src/plants/computed.ts",
    source: `export const load = async (name: string) => await import(name);
`,
  },
  {
    ...REQUIRE,
    file: "packages/core/src/plants/require.ts",
    source: `export const spec = require("@xvx/spec");
`,
  },
  {
    ...REQUIRE,
    file: "packages/spec/src/plants/create-require.ts",
    source: `import { createRequire } from "node:module";

export const load = createRequire(import.meta.url);
`,
  },
  {
    ...REQUIRE,
    file: "packages/core/src/plants/import-equals.ts",
    source: `import spec = require("@xvx/spec");

export const copy = spec;
`,
  },
];

const exemptPlants: readonly PackagePlant[] = [
  ["apps/xvx/src/index.ts", "@xvx/unlisted"],
  ["apps/xvx/src/playwright.ts", "@xvx/unlisted"],
  ["packages/core/src/schema/decode.ts", "@xvx/spec"],
  ["packages/core/src/testing/effect-test.ts", "@xvx/spec"],
  ["packages/spec/src/offline-view.ts", "@xvx/render"],
  ["packages/spec/src/plants/upward.test.ts", "@xvx/render"],
].map(([file = "", name = ""]) => ({
  ...GRAPH,
  file,
  source: reexport(name),
}));

const relativePlants: readonly PackagePlant[] = [
  {
    file: "packages/spec/src/plants/relative.ts",
    source: reexport("../../../core/src/index.ts"),
  },
  {
    file: "packages/render/src/plants/relative-same-layer.ts",
    source: reexport("../../../spec/src/index.ts"),
  },
  {
    file: "packages/core/src/plants/relative-upward.ts",
    source: reexport("../../../spec/src/index.ts"),
  },
  {
    file: "packages/core/src/plants/relative-app.ts",
    source: reexport("../../../../apps/xvx/src/index.ts"),
  },
].map((plant) => ({ ...RELATIVE, ...plant }));

const testingPlants: readonly PackagePlant[] = [
  ["apps/xvx/src/plants/helper.ts", "@xvx/core/testing"],
  ["packages/core/src/plants/own-helper.ts", "../testing/effect-test.ts"],
  ["packages/spec/src/plants/helper.ts", "@xvx/core/testing"],
  ["packages/spec/src/plants/effect-testing.ts", "effect/testing"],
].map(([file = "", name = ""]) => ({
  ...TESTING,
  file,
  source: reexport(name),
}));

const externalPlants: readonly PackagePlant[] = [
  ["apps/docs/src/plants/app.ts", "xvx-lint"],
  ["apps/docs/src/plants/playwright.ts", "playwright"],
  ["apps/xvx/src/plants/playwright.ts", "playwright"],
  ["packages/core/src/plants/app.ts", "xvx-lint"],
  ["packages/render/src/plants/app.ts", "xvx-lint/playwright"],
  ["packages/spec/src/plants/app.ts", "xvx-lint"],
  ["packages/core/src/plants/colorjs-lookalike.ts", "colorjsXio"],
  ["packages/core/src/plants/bun-test.ts", "bun:test"],
  ["packages/core/src/plants/sqlite.ts", "bun:sqlite"],
  ["packages/core/src/plants/files.ts", "node:fs"],
  ["packages/core/src/plants/playwright.ts", "playwright"],
  ["packages/spec/src/plants/playwright.ts", "playwright"],
  ["packages/render/src/plants/vega.ts", "vega"],
  ["packages/render/src/plants/interpreter.ts", "vega-interpreter"],
].map(([file = "", name = ""]) => ({
  ...EXTERNAL,
  file,
  source: reexport(name),
}));

const chokepointPlants: readonly PackagePlant[] = [
  {
    ...RUNNER,
    file: "apps/xvx/src/cli/runner.ts",
    source: `export { runPromise } from "effect/Effect";
`,
  },
  {
    code: "eslint(no-restricted-imports)",
    expected: "'@effect/platform-bun'",
    file: "apps/xvx/src/playwright.ts",
    source: `export { BunRuntime } from "@effect/platform-bun";
`,
  },
  {
    ...EXTERNAL,
    file: "apps/xvx/src/playwright.ts",
    source: `export { readFile } from "node:fs";
`,
  },
  {
    ...propertyBan("runPromise"),
    file: "apps/xvx/src/plants/run-promise.ts",
    source: `import { Effect } from "effect";

export const value = Effect.runPromise(Effect.void);
`,
  },
  {
    ...propertyBan("runMain"),
    file: "apps/xvx/src/playwright.ts",
    source: `import { BunRuntime } from "@effect/platform-bun";
import { Effect } from "effect";

BunRuntime.runMain(Effect.void);
`,
  },
  {
    ...RUNNER,
    file: "apps/xvx/src/playwright.ts",
    source: `export { runSync } from "effect/Effect";
`,
  },
  {
    code: "eslint(no-restricted-globals)",
    expected: "Network calls are restricted in production code.",
    file: "packages/core/src/plants/fetch.ts",
    source: `export const response = await fetch("https://example.com");
`,
  },
  {
    ...propertyBan("Bun.file"),
    file: "packages/core/src/plants/bun-file.ts",
    source: `export const handle = Bun.file("package.json");
`,
  },
  {
    ...propertyBan("Bun.spawn"),
    file: "packages/render/src/plants/spawn.ts",
    source: `export const child = Bun.spawn(["ls"]);
`,
  },
  {
    ...COMMAND,
    file: "packages/spec/src/plants/command.ts",
    source: `import { ChildProcess } from "effect/process";

export const command = ChildProcess.make("git", ["status"]);
`,
  },
];

const prototypeSource = `export const base = Map.prototype;
`;

const syntaxPlants: readonly PackagePlant[] = [
  {
    ...PROTOTYPE,
    file: "packages/spec/src/plants/prototype-read.ts",
    source: prototypeSource,
  },
  {
    ...PROTOTYPE,
    file: "packages/core/src/schema/decode.ts",
    source: `Array.prototype.at = () => null;
`,
  },
  ...[
    ["destructured", "const { prototype: base } = Map"],
    ["destructured-string", 'const { "prototype": base } = Map'],
    ["computed", 'const base = Map["prototype"]'],
  ].map(([name = "", declaration = ""]) => ({
    ...PROTOTYPE,
    file: `packages/spec/src/plants/prototype-${name}.ts`,
    source: `export ${declaration};
`,
  })),
  ...[
    ["member", "const decoder = new globalThis.TextDecoder()"],
    ["alias", "const Decoder = TextDecoder"],
    ["computed", 'const decoder = new globalThis["TextDecoder"]()'],
    ["destructured", "const { TextDecoder: Decoder } = globalThis"],
    ["destructured-string", 'const { "TextDecoder": Decoder } = globalThis'],
  ].map(([name = "", declaration = ""]) => ({
    ...TEXT_DECODER,
    file: `apps/xvx/src/plants/text-decoder-${name}.ts`,
    source: `export ${declaration};
`,
  })),
  ...[
    "apps/xvx/src/cli/text-decoder.ts",
    "packages/spec/src/offline-view.ts",
  ].map((file) => ({
    ...TEXT_DECODER,
    file,
    source: `export const decoder = new TextDecoder("utf-8", { fatal: true });
`,
  })),
  {
    ...REQUIRE,
    file: "packages/spec/src/offline-view.ts",
    source: `export const spec = require("@xvx/core");
`,
  },
];

/** Planted violations covering package-graph, allowlist, and chokepoint rules in oxlint.policy.ts. */
export const packagePlants: readonly PackagePlant[] = [
  ...graphPlants,
  ...formPlants,
  ...exemptPlants,
  ...relativePlants,
  ...testingPlants,
  ...externalPlants,
  ...chokepointPlants,
  ...syntaxPlants,
];

/** Clean sources permitted by the XVX package layer graph and syntax bans. */
export const cleanPackageSources: readonly Omit<Plant, "expected">[] = [
  {
    file: "apps/xvx/src/playwright.ts",
    source: `import { Effect } from "effect";
import type { Page } from "playwright";

export const inspect = async (page: Page) => await Effect.runPromise(Effect.succeed(page.url()));
`,
  },
  {
    file: "apps/xvx/src/playwright.test.ts",
    source: `export { chromium } from "playwright";
`,
  },
  {
    file: "apps/xvx/src/clean/stdin.ts",
    source: `import { Effect } from "effect";
import { Stdio } from "effect/Stdio";

export const input = Stdio.pipe(Effect.map((io) => io.stdin));
`,
  },
  ...["core", "render", "spec"].map((target) => ({
    file: `apps/xvx/src/clean/to-${target}.ts`,
    source: reexport(`@xvx/${target}`),
  })),
  ...["render", "spec"].map((folder) => ({
    file: `packages/${folder}/src/clean/to-core.ts`,
    source: reexport("@xvx/core"),
  })),
  {
    file: "apps/docs/src/clean/to-core.ts",
    source: reexport("@xvx/core"),
  },
  {
    file: "apps/docs/src/clean/audit.test.ts",
    source: `export { value as renderValue } from "@xvx/render";

export { value as specValue } from "@xvx/spec";
`,
  },
  {
    file: "packages/core/src/clean/colorjs.ts",
    source: reexport("colorjs.io"),
  },
  {
    file: "packages/core/src/clean/colorjs-module.d.ts",
    source: `declare module "colorjs.io" {
  export const value: number;
}
`,
  },
  { file: "packages/spec/src/offline-view.ts", source: prototypeSource },
  {
    file: "packages/spec/src/clean/helper.test.ts",
    source: reexport("@xvx/core/testing"),
  },
];
