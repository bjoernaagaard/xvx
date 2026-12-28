import {
  filterDiagnosticsByProfile,
  RULE_CATALOG,
  ruleProfileSchema,
} from "@xvx/core";
import { Data, Effect, Runtime } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { FileSystem } from "effect/FileSystem";

import { version } from "../../package.json" with { type: "json" };
import { LintFailedError } from "./lint-failed-error.ts";
import { printDiagnostics, printRules } from "./output.ts";

class InputReadError extends Data.TaggedError("InputReadError")<{
  readonly cause: unknown;
  readonly path: string;
}> {
  override readonly [Runtime.errorExitCode] = 3;

  override get message() {
    return `Could not read figure input: ${this.path}`;
  }
}

const wrapSvgAsHtml = (svg: string) =>
  `<!doctype html><html lang="en"><head><title>SVG Figure</title></head><body style="background:#ffffff;margin:0"><main>${svg}</main></body></html>`;

const checkSpec = (content: string, uri: string) =>
  Effect.gen(function* runSpec() {
    const { lintVegaLiteSpec } = yield* Effect.promise(
      async () => await import("@xvx/spec")
    );

    return yield* lintVegaLiteSpec(content, uri);
  });

const checkRendered = (html: string, uri: string) =>
  Effect.gen(function* runRendered() {
    const { ChromeBrowser, lintRenderedHtml } = yield* Effect.promise(
      async () => await import("@xvx/render")
    );

    return yield* Effect.scoped(
      lintRenderedHtml(html, uri).pipe(Effect.provide(ChromeBrowser.layer))
    );
  });

const checkCommand = Command.make(
  "check",
  {
    file: Argument.String("file").pipe(
      Argument.withDescription(
        "Path to a Vega-Lite JSON spec (.vl.json/.json), HTML, or SVG figure"
      )
    ),
    format: Flag.Literals("format", ["text", "json", "sarif"]).pipe(
      Flag.withDefault("text"),
      Flag.withDescription("Diagnostic output format")
    ),
    profile: Flag.Literals("profile", ruleProfileSchema.literals).pipe(
      Flag.withDefault("default"),
      Flag.withDescription("Rule profile to enforce")
    ),
  },
  ({ file, format, profile }) =>
    Effect.gen(function* runCheck() {
      const fs = yield* FileSystem;

      const content = yield* fs
        .readFileString(file)
        .pipe(
          Effect.mapError((cause) => new InputReadError({ cause, path: file }))
        );

      const lower = file.toLowerCase();

      const rawDiagnostics = lower.endsWith(".json")
        ? yield* checkSpec(content, file)
        : yield* checkRendered(
            lower.endsWith(".svg") ? wrapSvgAsHtml(content) : content,
            file
          );

      const diagnostics = filterDiagnosticsByProfile(rawDiagnostics, profile);

      yield* printDiagnostics(diagnostics, format, version);

      const errorCount = diagnostics.filter(
        (item) => item.outcome === "failed" && item.severity === "error"
      ).length;

      if (errorCount > 0) {
        return yield* new LintFailedError({ errorCount });
      }

      return yield* Effect.void;
    })
).pipe(
  Command.withDescription("Lint a figure specification or rendered HTML/SVG")
);

const rulesCommand = Command.make(
  "rules",
  {
    format: Flag.Literals("format", ["text", "json"]).pipe(
      Flag.withDefault("text"),
      Flag.withDescription("Rule catalog output format")
    ),
    profile: Flag.Literals("profile", ruleProfileSchema.literals).pipe(
      Flag.withDefault("default"),
      Flag.withDescription("Filter rules enabled in a profile")
    ),
  },
  ({ format, profile }) =>
    printRules(
      RULE_CATALOG.filter((rule) => rule.profiles.includes(profile)),
      format
    )
).pipe(Command.withDescription("List built-in XVX rules and citations"));

/** Root `xvx` CLI command. */
export const xvxCommand = Command.make("xvx").pipe(
  Command.withDescription("Agent-first figure linter"),
  Command.withSubcommands([checkCommand, rulesCommand])
);
