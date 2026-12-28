import { Console, Data, Effect, Option, Runtime, Stream } from "effect";
import { FileSystem } from "effect/FileSystem";
import { Stdio } from "effect/Stdio";

import { UsageError } from "./usage-error.ts";

const MAX_STDIN_BYTES = 16 * 1024 * 1024;

type InputFormat = "html" | "svg" | "vl.json";

export class InputError extends Data.TaggedError("InputError")<{
  readonly cause?: unknown;
  readonly message: string;
}> {
  override readonly [Runtime.errorExitCode] = 3;
}

const invalidUsage = (cause: string) =>
  Effect.andThen(Console.error(cause), Effect.fail(new UsageError({ cause })));

/** Checks the complete invocation before opening any files or reading stdin. */
export const validateStdin = (
  files: readonly string[],
  inputFormat: Option.Option<InputFormat>,
  stdinFilename: Option.Option<string>
) => {
  const count = files.filter((file) => file === "-").length;

  if (count > 1) {
    return invalidUsage("Standard input (-) can only appear once.");
  }

  if (count === 1 && Option.isNone(inputFormat)) {
    return invalidUsage("Standard input (-) requires --input-format.");
  }

  if (
    count === 0 &&
    (Option.isSome(inputFormat) || Option.isSome(stdinFilename))
  ) {
    return invalidUsage(
      "--input-format and --stdin-filename require standard input (-)."
    );
  }

  return Effect.void;
};

const fileFormat: (file: string) => InputFormat | null = (file) => {
  const lower = file.toLowerCase();

  if (lower.endsWith(".json")) {
    return "vl.json";
  }

  if (lower.endsWith(".svg")) {
    return "svg";
  }

  if (lower.endsWith(".html") || lower.endsWith(".htm")) {
    return "html";
  }

  return null;
};

const invalidEncoding = (cause: unknown) =>
  new InputError({ cause, message: "Standard input is not valid UTF-8." });

const stdinReadError = (cause: unknown) =>
  new InputError({ cause, message: "Could not read standard input." });

const readStdin = Effect.gen(function* readStandardInput() {
  const { stdin } = yield* Stdio;
  const decoder = new TextDecoder("utf-8", { fatal: true });

  const parts: string[] = [];
  let size = 0;
  yield* stdin.pipe(
    Stream.mapError((error) => stdinReadError(error.cause ?? error)),
    Stream.runForEach((chunk) => {
      size += chunk.byteLength;

      if (size > MAX_STDIN_BYTES) {
        return Effect.fail(
          new InputError({
            message: "Standard input exceeds the 16 MiB limit.",
          })
        );
      }

      return Effect.try({
        catch: invalidEncoding,
        try: () => parts.push(decoder.decode(chunk, { stream: true })),
      });
    }),
    Effect.catchDefect((cause) => Effect.fail(stdinReadError(cause)))
  );
  parts.push(
    yield* Effect.try({ catch: invalidEncoding, try: () => decoder.decode() })
  );

  return parts.join("");
});

/** Resolves each input's diagnostic URI and defers reading until after format validation. */
export const resolveInput = (
  file: string,
  inputFormat: Option.Option<InputFormat>,
  stdinFilename: Option.Option<string>
) => {
  if (file === "-" && Option.isSome(inputFormat)) {
    return {
      content: readStdin,
      format: inputFormat.value,
      uri: Option.getOrElse(stdinFilename, () => `stdin.${inputFormat.value}`),
    };
  }

  const format = fileFormat(file);

  const content =
    format === null
      ? Effect.fail(
          new InputError({
            message:
              "Unsupported file extension. Expected .vl.json, .json, .html, .htm or .svg.",
          })
        )
      : FileSystem.pipe(
          Effect.flatMap((fs) => fs.readFileString(file)),
          Effect.mapError(
            (failure) =>
              new InputError({
                cause: failure.cause ?? failure,
                message: "Could not read figure input.",
              })
          )
        );

  return { content, format, uri: file };
};
