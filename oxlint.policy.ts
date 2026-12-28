const RUNNERS = [
  "makeRunMain",
  "runMain",
  ...["Callback", "Fork", "Promise", "PromiseExit", "Sync", "SyncExit"].flatMap(
    (name) => [`run${name}`, `run${name}With`]
  ),
];

const DECODERS = [
  "asserts",
  ...["decode", "decodeUnknown"].flatMap((prefix) =>
    ["Effect", "Exit", "Option", "Promise", "Result", "Sync"].map(
      (suffix) => `${prefix}${suffix}`
    )
  ),
];

const BUN_COMMANDS = ["$", "spawn", "spawnSync"];
const BUN_CORE_FS = ["Glob", "file", "write"];
const PROMISE_COMBINATORS = ["all", "allSettled", "race", "any"];

const RUNNER_MODULES = ["effect/Effect", "@effect/platform-bun/BunRuntime"];
const DECODER_MODULES = ["effect/Schema", "effect/SchemaParser"];

interface WorkspaceImports {
  readonly external: readonly string[];
  readonly internal: readonly string[];
  readonly testExternal?: readonly string[];
  readonly testInternal?: readonly string[];
}

const WORKSPACES = {
  "apps/docs": {
    external: [
      "@astrojs/markdown-satteri",
      "@astrojs/starlight",
      "astro",
      "astro-mermaid",
      "satteri",
      "starlight-links-validator",
      "starlight-llms-txt",
    ],
    internal: ["core"],
    testExternal: [
      "bun:test",
      "effect",
      "effect/testing",
      "node:path",
      "playwright",
    ],
    testInternal: ["render", "spec"],
  },
  "apps/xvx": {
    external: ["@effect/platform-bun", "effect"],
    internal: ["core", "render", "spec"],
    testExternal: [
      "bun:test",
      "effect/testing",
      "node:fs",
      "node:os",
      "node:path",
      "playwright",
    ],
  },
  "packages/core": {
    external: ["colorjs.io", "culori", "effect", "rbush", "sarif"],
    internal: [],
    testExternal: ["bun:test", "effect/testing"],
  },
  "packages/render": {
    external: ["@axe-core/playwright", "axe-core", "effect", "playwright"],
    internal: ["core"],
    testExternal: ["bun:test", "effect/testing"],
  },
  "packages/spec": {
    external: [
      "@stoplight/spectral-core",
      "@stoplight/spectral-functions",
      "@stoplight/spectral-parsers",
      "@stoplight/spectral-ref-resolver",
      "effect",
      "vega",
      "vega-interpreter",
      "vega-lite",
    ],
    internal: ["core"],
    testExternal: ["bun:test", "effect/testing"],
  },
} satisfies Record<string, WorkspaceImports>;

const MESSAGES = {
  bunCrypto:
    "Use Bun.CryptoHasher, crypto.getRandomValues(...).toHex(), or crypto.randomUUID().",
  bunHttp: "Use Bun.serve or effect/http.",
  bunSqlite: "Use bun:sqlite.",
  bunTooling: "Use Bun 1.5.0 native tooling.",
  clock: "Read the time from Clock or a nowMs argument.",
  coreFs: "@xvx/core is portable and must not access the local filesystem.",
  decode: "Decode through packages/core/src/schema/decode.ts.",
  external: "This package lists its external modules in oxlint.policy.ts.",
  graph: "The package layer graph does not allow this import.",
  importPath: "Give import() a string literal, so that the lint can check it.",
  importType: "Use import type, so that the lint can check it.",
  jsonParse:
    "Decode JSON through Schema.fromJsonString in packages/core/src/schema/decode.ts.",
  network: "Network calls are restricted in production code.",
  promises: "Use Effect.all, Effect.forEach, or Effect.raceFirst.",
  prototypeAccess:
    "Use the owner's public API. A verified gap needs a one-file exemption in oxlint.config.ts.",
  requireCall: "Use import, so that the lint can check it.",
  run: "Return the Effect. Only a runtime edge file runs it.",
  spawn: "Spawning subprocesses is restricted in production code.",
  testing: "Only tests and testing folders import test helpers.",
  textDecoder: "Use Channel.decodeText from effect.",
  timers: "Use Effect.sleep, Effect.yieldNow, Schedule, or Clock.",
  timeout: "Use Effect.timeoutOrElse.",
  zod: "Use Schema from effect.",
};

const BANNED_PACKAGES = [
  ...["node:sqlite", "better-sqlite3"].map((name) => ({
    message: MESSAGES.bunSqlite,
    name,
  })),
  ...["node:http", "node:https", "http", "https", "express", "ws"].map(
    (name) => ({ message: MESSAGES.bunHttp, name })
  ),
  ...["dotenv", "vitest", "jest", "prettier", "eslint", "oxlint", "oxfmt"].map(
    (name) => ({ message: MESSAGES.bunTooling, name })
  ),
];

const BANNED_TIMERS = [
  "timers",
  "timers/promises",
  "node:timers",
  "node:timers/promises",
].map((name) => ({ message: MESSAGES.timers, name }));

const BANNED_NETWORK_IMPORTS = [
  { importNames: ["fetch"], message: MESSAGES.network, name: "bun" },
  {
    importNames: ["FetchHttpClient"],
    message: MESSAGES.network,
    name: "effect/http",
  },
  { message: MESSAGES.network, name: "effect/http/FetchHttpClient" },
];

const BANNED_COMMAND_IMPORTS = [
  { message: MESSAGES.spawn, name: "child_process" },
  { message: MESSAGES.spawn, name: "node:child_process" },
  { message: MESSAGES.spawn, name: "effect/process/ChildProcess" },
  {
    importNames: ["ChildProcess"],
    message: MESSAGES.spawn,
    name: "effect/process",
  },
];

interface SyntaxExemptions {
  readonly prototypeAccess?: boolean;
}

interface Exemptions extends SyntaxExemptions {
  readonly coreFs?: boolean;
  readonly decoders?: boolean;
  readonly jsonParse?: boolean;
  readonly network?: boolean;
  readonly promises?: boolean;
  readonly runner?: "runFork" | "runMain" | "runPromise";
  readonly spawn?: boolean;
  readonly timers?: boolean;
}

interface ImportExemptions extends Exemptions {
  readonly testing?: boolean;
  readonly workspace?: WorkspaceImports;
}

const matchNames = (names: readonly string[]) =>
  names.map((name) => RegExp.escape(name)).join("|");

const restrictWorkspace = ({ external, internal }: WorkspaceImports) => [
  {
    message: MESSAGES.graph,
    regex: `^@xvx/(?!(?:${matchNames(internal)})(?:/|$))`,
  },
  {
    message: MESSAGES.external,
    regex: `^(?!\\.|@xvx/|(?:${matchNames(external)})(?:/|$))`,
  },
];

const restrictImports = ({
  decoders = false,
  network = false,
  runner,
  spawn = false,
  testing = false,
  timers = false,
  workspace,
}: ImportExemptions) => ({
  "no-restricted-imports": [
    "error",
    {
      paths: [
        { message: MESSAGES.zod, name: "zod" },
        ...BANNED_PACKAGES,
        {
          importNames: [
            "createHash",
            "createHmac",
            "randomBytes",
            "randomUUID",
          ],
          message: MESSAGES.bunCrypto,
          name: "node:crypto",
        },
        ...(timers ? [] : BANNED_TIMERS),
        {
          importNames: ["default"],
          message: "Use the Bun global.",
          name: "bun",
        },
        ...(network ? [] : BANNED_NETWORK_IMPORTS),
        ...(spawn
          ? []
          : [
              {
                importNames: BUN_COMMANDS,
                message: MESSAGES.spawn,
                name: "bun",
              },
            ]),
        ...BANNED_COMMAND_IMPORTS,
        ...RUNNER_MODULES.map((name) => ({
          importNames: RUNNERS.filter((importName) => importName !== runner),
          message: MESSAGES.run,
          name,
        })),
        ...(testing
          ? []
          : [
              {
                message: MESSAGES.testing,
                name: "effect/testing",
              },
            ]),
        ...(decoders ? [] : DECODER_MODULES).map((name) => ({
          importNames: DECODERS,
          message: MESSAGES.decode,
          name,
        })),
      ],
      patterns: [
        { group: ["zod/**"], message: MESSAGES.zod },
        ...(testing
          ? []
          : [
              {
                group: ["effect/testing/**"],
                message: MESSAGES.testing,
              },
              {
                message: MESSAGES.testing,
                regex: "^(?:@xvx/[^/]+|\\.{1,2}(?:/.*)?)/testing(?:/|$)",
              },
            ]),
        ...(workspace === undefined ? [] : restrictWorkspace(workspace)),
      ],
    },
  ],
});

const restrictProperties = ({
  coreFs = false,
  decoders = false,
  jsonParse = false,
  network = false,
  promises = false,
  runner,
  spawn = false,
}: Exemptions) => ({
  "no-restricted-properties": [
    "error",
    ...RUNNERS.flatMap((property) =>
      property === runner ? [] : [{ message: MESSAGES.run, property }]
    ),
    ...(decoders ? [] : DECODERS).map((property) => ({
      message: MESSAGES.decode,
      property,
    })),
    { message: "Use the Bun global.", object: "globalThis", property: "Bun" },
    { message: MESSAGES.clock, object: "Date", property: "now" },
    { message: MESSAGES.timeout, object: "AbortSignal", property: "timeout" },
    ...(jsonParse
      ? []
      : [{ message: MESSAGES.jsonParse, object: "JSON", property: "parse" }]),
    ...(promises ? [] : PROMISE_COMBINATORS).map((property) => ({
      message: MESSAGES.promises,
      object: "Promise",
      property,
    })),
    ...(network ? [] : ["Bun", "globalThis"]).map((object) => ({
      message: MESSAGES.network,
      object,
      property: "fetch",
    })),
    ...(spawn ? [] : BUN_COMMANDS).map((property) => ({
      message: MESSAGES.spawn,
      object: "Bun",
      property,
    })),
    ...(coreFs
      ? BUN_CORE_FS.map((property) => ({
          message: MESSAGES.coreFs,
          object: "Bun",
          property,
        }))
      : []),
    { message: MESSAGES.spawn, object: "ChildProcess", property: "make" },
  ],
});

const restrictSyntax = ({ prototypeAccess = false }: SyntaxExemptions) => ({
  "no-restricted-syntax": [
    "error",
    { message: MESSAGES.importType, selector: "TSImportType" },
    {
      message: MESSAGES.importPath,
      selector: "ImportExpression[source.type!='Literal']",
    },
    {
      message: MESSAGES.requireCall,
      selector:
        ":matches(TSImportEqualsDeclaration, Identifier[name=/^(?:createRequire|require)$/])",
    },
    {
      message: MESSAGES.textDecoder,
      selector:
        ":matches(Identifier[name='TextDecoder'], MemberExpression[property.value='TextDecoder'], ObjectPattern > Property[key.value='TextDecoder'])",
    },
    ...(prototypeAccess
      ? []
      : [
          {
            message: MESSAGES.prototypeAccess,
            selector:
              ":matches(MemberExpression[property.name='prototype'], MemberExpression[property.value='prototype'], ObjectPattern > Property[key.name='prototype'], ObjectPattern > Property[key.value='prototype'])",
          },
        ]),
  ],
});

const workspaceOverrides = Object.entries<WorkspaceImports>(WORKSPACES).flatMap(
  ([folder, workspace]) => {
    const baseRules =
      folder === "packages/core"
        ? {
            ...restrictImports({ workspace }),
            ...restrictProperties({ coreFs: true }),
          }
        : restrictImports({ workspace });

    return [
      {
        files: [`${folder}/**`],
        rules: baseRules,
      },
      {
        files: [`${folder}/**/*.test.ts`, `${folder}/src/testing/**`],
        rules: restrictImports({
          network: true,
          spawn: true,
          testing: true,
          timers: true,
          workspace:
            workspace.testExternal || workspace.testInternal
              ? {
                  ...workspace,
                  external: [
                    ...workspace.external,
                    ...(workspace.testExternal ?? []),
                  ],
                  internal: [
                    ...workspace.internal,
                    ...(workspace.testInternal ?? []),
                  ],
                }
              : workspace,
        }),
      },
    ];
  }
);

const exempt = (files: readonly string[], options: ImportExemptions) => {
  const coreFs =
    options.coreFs ?? options.workspace === WORKSPACES["packages/core"];

  return {
    files: [...files],
    rules: {
      ...restrictImports(options),
      ...restrictProperties({ ...options, coreFs }),
      ...restrictSyntax(options),
    },
  };
};

const TESTS = ["**/*.test.ts", "{apps,packages}/*/src/testing/**/*.ts"];

const PACKAGE_ENTRYPOINTS = [
  "packages/*/src/index.ts",
  "{apps,packages}/*/src/testing/index.ts",
];

const PACKAGE_SCRIPTS = [
  "fix",
  "verify",
  "verify:build",
  "verify:check",
  "verify:checks",
  "verify:effect-tsgo",
  "verify:fmt",
  "verify:lint",
  "verify:test",
];

/** XVX package-graph, chokepoint, and anti-monolith lint policy. */
export const xvxLintPolicy = {
  MESSAGES,
  PACKAGE_ENTRYPOINTS,
  PACKAGE_SCRIPTS,
  TESTS,
  WORKSPACES,
  exempt,
  restrictImports,
  restrictProperties,
  restrictSyntax,
  workspaceOverrides,
};
