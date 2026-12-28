import { defineConfig } from "ultracite/bun";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import landmines from "ultracite/oxlint/landmines";

import { xvxLintPolicy } from "./oxlint.policy.ts";

const {
  MESSAGES,
  PACKAGE_ENTRYPOINTS,
  PACKAGE_SCRIPTS,
  TESTS,
  WORKSPACES,
  exempt,
  restrictImports,
  restrictProperties,
  workspaceOverrides,
} = xvxLintPolicy;

export default defineConfig({
  env: core.env,
  extends: [core, landmines, antiSlop],
  ignorePatterns: [...(core.ignorePatterns ?? []), "sources/**"],
  jsPlugins: landmines.jsPlugins,
  options: { typeAware: true },
  overrides: [
    {
      files: PACKAGE_ENTRYPOINTS,
      rules: { "landmines/max-exports-per-module": "off" },
    },
    ...workspaceOverrides,
    {
      files: TESTS,
      rules: {
        ...restrictProperties({
          jsonParse: true,
          network: true,
          promises: true,
          spawn: true,
        }),
        "no-restricted-globals": "off",
      },
    },
    exempt(["apps/xvx/src/index.ts"], {
      runner: "runMain",
      workspace: WORKSPACES["apps/xvx"],
    }),
    exempt(["apps/xvx/src/playwright.ts"], {
      runner: "runPromise",
      workspace: {
        ...WORKSPACES["apps/xvx"],
        external: [
          ...WORKSPACES["apps/xvx"].external.filter(
            (pkg) => pkg !== "@effect/platform-bun"
          ),
          "playwright",
        ],
      },
    }),
    exempt(["packages/core/src/testing/effect-test.ts"], {
      runner: "runPromise",
      testing: true,
      workspace: {
        ...WORKSPACES["packages/core"],
        external: [
          ...WORKSPACES["packages/core"].external,
          ...WORKSPACES["packages/core"].testExternal,
        ],
      },
    }),
    exempt(["packages/core/src/schema/decode.ts"], {
      decoders: true,
      workspace: WORKSPACES["packages/core"],
    }),
  ],
  rules: {
    ...restrictImports({}),
    ...restrictProperties({}),
    "import/no-relative-packages": "error",
    "landmines/max-exports-per-module": ["error", { max: 10 }],
    "landmines/max-file-lines": ["error", { max: 500 }],
    "landmines/max-files-per-directory": ["error", { max: 20 }],
    "landmines/no-comments": [
      "error",
      { allow: ["WARNING", "SAFETY", "Gap", "Upstream"] },
    ],
    "landmines/no-github-scripts": "error",
    "landmines/no-inline-hex-encoding": "error",
    "landmines/no-prefix-cluster": "error",
    "landmines/no-scripts-directory": "error",
    "landmines/package-scripts": ["error", { names: PACKAGE_SCRIPTS }],
    "no-restricted-globals": [
      "error",
      { message: MESSAGES.network, name: "fetch" },
      { message: MESSAGES.timers, name: "setTimeout" },
      { message: MESSAGES.timers, name: "setInterval" },
    ],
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
    ],
  },
});
