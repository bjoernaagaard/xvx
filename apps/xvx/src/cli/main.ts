import {
  filterDiagnosticsByProfile,
  RULE_CATALOG,
  ruleProfileSchema,
} from "@xvx/core";
import type { Diagnostic } from "@xvx/core";
import { Effect, Layer, pipe } from "effect";
import { Argument, Command, Flag } from "effect/cli";

import { version } from "../../package.json" with { type: "json" };
import { BatchFailedError } from "./batch-failed-error.ts";
import { InputError, resolveInput, validateStdin } from "./input.ts";
import { LintFailedError } from "./lint-failed-error.ts";
import {
  atNotebookOutput,
  readFigurePayload,
  readNotebookFigures,
  reportRasterFigure,
} from "./notebook.ts";
import type { NotebookFigure } from "./notebook.ts";
import {
  formatInputError,
  printDiagnostics,
  printInputError,
  printRules,
} from "./output.ts";

const wrapFragment = (title: string, content: string) =>
  `<!doctype html><html lang="en"><head><title>${title}</title></head><body style="background:#ffffff;margin:0"><main>${content}</main></body></html>`;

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

    return wrapFragment("SVG Figure", svg);
  });

type SpecFormat = "json" | "vg.json" | "vl.json";

interface FigureSource {
  readonly content: string;
  readonly format: "html" | "svg" | SpecFormat;
}

const checkSpec = (format: SpecFormat, content: string, uri: string) =>
  Effect.gen(function* runSpec() {
    const { detectSpecKind, lintVegaLiteSpec, lintVegaSpec } =
      yield* Effect.tryPromise({
        catch: (cause) =>
          new InputError({ cause, message: "Could not load the spec engine." }),
        try: async () => await import("@xvx/spec"),
      });

    const isRawVega =
      format === "vg.json" ||
      (format === "json" && detectSpecKind(content) === "vega");

    return yield* isRawVega
      ? lintVegaSpec(content, uri)
      : lintVegaLiteSpec(content, uri);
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
        "Vega-Lite or Vega JSON, Jupyter notebook, HTML or SVG paths, or - for standard input"
      ),
      Argument.atLeast(1)
    ),
    format: Flag.Literals("format", ["text", "json", "sarif"]).pipe(
      Flag.withDefault("text"),
      Flag.withDescription("Diagnostic output format")
    ),
    inputFormat: Flag.Literals("input-format", [
      "svg",
      "html",
      "vl.json",
      "vg.json",
      "ipynb",
    ]).pipe(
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

      const inputs = files.map((file) =>
        resolveInput(file, inputFormat, stdinFilename)
      );

      const recordFailure = (uri: string) => (error: Error) => {
        executionErrors.push(formatInputError(uri, error));
        const none: readonly Diagnostic[] = [];

        return Effect.as(printInputError(uri, error), none);
      };

      const checkFigure = (figure: FigureSource, uri: string) =>
        Effect.gen(function* checkSource() {
          if (figure.format !== "html" && figure.format !== "svg") {
            return yield* checkSpec(figure.format, figure.content, uri);
          }

          const html =
            figure.format === "svg"
              ? yield* wrapSvgAsHtml(figure.content)
              : figure.content;

          const render = yield* renderer;

          return yield* render(html, uri);
        });

      const checkSavedFigure = (figure: NotebookFigure, uri: string) =>
        Effect.gen(function* checkSaved() {
          if (figure.format === "raster") {
            return [reportRasterFigure(uri)];
          }

          if (figure.format === "malformed") {
            return yield* new InputError({
              message:
                "Malformed notebook output. Expected a known output type and a MIME bundle.",
            });
          }

          const payload = yield* readFigurePayload(figure);

          const content =
            figure.format === "html"
              ? wrapFragment("Notebook output", payload)
              : payload;

          return yield* checkFigure({ content, format: figure.format }, uri);
        });

      const checkNotebook = (content: string, uri: string) =>
        Effect.gen(function* checkSavedOutputs() {
          const figures = yield* readNotebookFigures(content);

          const results = yield* pipe(
            figures,
            Effect.forEach((figure) => {
              const fragment = `#cell=${figure.cell}&output=${figure.output}`;
              const figureUri = `${uri}${fragment}`;

              const location =
                format === "sarif" ? { uri, fragment } : { uri: figureUri };

              return checkSavedFigure(figure, figureUri).pipe(
                Effect.map((items) => items.map(atNotebookOutput(location))),
                Effect.catch(recordFailure(figureUri))
              );
            })
          );

          return results.flat();
        });

      const results = yield* pipe(
        inputs,
        Effect.forEach(({ read, uri }) =>
          Effect.gen(function* checkInput() {
            const { content, format: inputKind } = yield* read;

            return yield* inputKind === "ipynb"
              ? checkNotebook(content, uri)
              : checkFigure({ content, format: inputKind }, uri);
          }).pipe(Effect.catch(recordFailure(uri)))
        ),
        Effect.scoped
      );

      const diagnostics = filterDiagnosticsByProfile(results.flat(), profile);

      const batch =
        inputs.length > 1 || inputs.some((input) => input.isNotebook);

      if (
        diagnostics.length > 0 ||
        executionErrors.length === 0 ||
        format === "sarif" ||
        (batch && format === "json")
      ) {
        yield* printDiagnostics(
          diagnostics,
          format,
          version,
          batch,
          executionErrors
        );
      }

      if (executionErrors.length > 0) {
        return yield* new BatchFailedError({ count: executionErrors.length });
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
    "Lint Vega-Lite and Vega specifications, rendered HTML/SVG figures and saved Jupyter notebook outputs"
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
