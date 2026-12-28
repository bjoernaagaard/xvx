import {
  filterDiagnosticsByProfile,
  RULE_CATALOG,
  ruleProfileSchema,
} from "@xvx/core";
import { Effect, Layer } from "effect";
import { Argument, Command, Flag } from "effect/cli";

import { version } from "../../package.json" with { type: "json" };
import { BatchFailedError } from "./batch-failed-error.ts";
import { InputError, resolveInput, validateStdin } from "./input.ts";
import { LintFailedError } from "./lint-failed-error.ts";
import {
  formatInputError,
  printDiagnostics,
  printInputError,
  printRules,
} from "./output.ts";

const wrapSvgAsHtml = (svg: string) =>
  Effect.gen(function* prepareSvg() {
    const hasSvg = yield* Effect.try({
      catch: (cause) =>
        new InputError({ cause, message: "Could not parse SVG input." }),
      try: () => {
        let found = false;
        new HTMLRewriter()
          .on("svg", {
            element() {
              found = true;
            },
          })
          .transform(svg);

        return found;
      },
    });

    if (!hasSvg) {
      return yield* new InputError({
        message: "SVG input does not contain an <svg> element.",
      });
    }

    return `<!doctype html><html lang="en"><head><title>SVG Figure</title></head><body style="background:#ffffff;margin:0"><main>${svg}</main></body></html>`;
  });

const checkSpec = (content: string, uri: string) =>
  Effect.gen(function* runSpec() {
    const { lintVegaLiteSpec } = yield* Effect.tryPromise({
      catch: (cause) =>
        new InputError({ cause, message: "Could not load the spec engine." }),
      try: async () => await import("@xvx/spec"),
    });

    return yield* lintVegaLiteSpec(content, uri);
  });

const acquireRenderer = Effect.gen(function* acquireRenderer() {
  const { ChromeBrowser, lintRenderedHtml } = yield* Effect.tryPromise({
    catch: (cause) =>
      new InputError({ cause, message: "Could not load the render engine." }),
    try: async () => await import("@xvx/render"),
  });

  const browser = yield* Layer.build(ChromeBrowser.layer);

  return (html: string, uri: string) =>
    Effect.scoped(lintRenderedHtml(html, uri).pipe(Effect.provide(browser)));
});

const checkCommand = Command.make(
  "check",
  {
    files: Argument.String("files").pipe(
      Argument.withDescription(
        "Vega-Lite JSON, HTML or SVG paths, or - for standard input"
      ),
      Argument.atLeast(1)
    ),
    format: Flag.Literals("format", ["text", "json", "sarif"]).pipe(
      Flag.withDefault("text"),
      Flag.withDescription("Diagnostic output format")
    ),
    inputFormat: Flag.Literals("input-format", ["svg", "html", "vl.json"]).pipe(
      Flag.withDescription("Required format for standard input (-)"),
      Flag.optional
    ),
    stdinFilename: Flag.String("stdin-filename").pipe(
      Flag.withDescription("Filename to report for standard input"),
      Flag.optional
    ),
    profile: Flag.Literals("profile", ruleProfileSchema.literals).pipe(
      Flag.withDefault("default"),
      Flag.withDescription("Rule profile to enforce")
    ),
  },
  ({ files, format, inputFormat, profile, stdinFilename }) =>
    Effect.gen(function* runCheck() {
      yield* validateStdin(files, inputFormat, stdinFilename);

      const renderer = yield* Effect.cached(acquireRenderer);
      const executionErrors: string[] = [];

      const [results, failures] = yield* Effect.scoped(
        Effect.partition(files, (file) => {
          const input = resolveInput(file, inputFormat, stdinFilename);

          return Effect.gen(function* checkInput() {
            const content = yield* input.content;

            if (input.format === "vl.json") {
              return yield* checkSpec(content, input.uri);
            }

            const html =
              input.format === "svg" ? yield* wrapSvgAsHtml(content) : content;

            const render = yield* renderer;

            return yield* render(html, input.uri);
          }).pipe(
            Effect.tapError((error) => {
              executionErrors.push(formatInputError(input.uri, error));

              return printInputError(input.uri, error);
            })
          );
        })
      );

      const diagnostics = filterDiagnosticsByProfile(results.flat(), profile);
      const batch = files.length > 1;

      if (
        diagnostics.length > 0 ||
        failures.length === 0 ||
        (batch && format !== "text")
      ) {
        yield* printDiagnostics(
          diagnostics,
          format,
          version,
          batch,
          executionErrors
        );
      }

      if (failures.length > 0) {
        return yield* new BatchFailedError({ count: failures.length });
      }

      const errorCount = diagnostics.filter(
        (item) => item.outcome === "failed" && item.severity === "error"
      ).length;

      if (errorCount > 0) {
        return yield* new LintFailedError({ errorCount });
      }

      return yield* Effect.void;
    })
).pipe(
  Command.withDescription(
    "Lint Vega-Lite specifications and rendered HTML/SVG figures"
  )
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
