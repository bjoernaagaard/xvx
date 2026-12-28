import { Console, Data, Effect, Option, Runtime, Stream } from "effect";
import { FileSystem } from "effect/FileSystem";
import { Stdio } from "effect/Stdio";

import { UsageError } from "./usage-error.ts";

const MAX_INPUT_BYTES = 16 * 1024 * 1024;

type InputFormat = "html" | "ipynb" | "svg" | "vg.json" | "vl.json";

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

const fileFormat: (file: string) => InputFormat | "json" | null = (file) => {
  const lower = file.toLowerCase();

  if (lower.endsWith(".vg.json")) {
    return "vg.json";
  }

  if (lower.endsWith(".vl.json")) {
    return "vl.json";
  }

  if (lower.endsWith(".json")) {
    return "json";
  }

  if (lower.endsWith(".ipynb")) {
    return "ipynb";
  }

  if (lower.endsWith(".svg")) {
    return "svg";
  }

  if (lower.endsWith(".html") || lower.endsWith(".htm")) {
    return "html";
  }

  return null;
};

const fileReadError = (cause: unknown) =>
  new InputError({ cause, message: "Could not read figure input." });

const stdinReadError = (cause: unknown) =>
  new InputError({ cause, message: "Could not read standard input." });

const invalidEncoding = (name: string) => (cause: unknown) =>
  new InputError({ cause, message: `${name} is not valid UTF-8.` });

interface ReadFailure {
  readonly cause?: unknown;
}

const readBounded = (
  source: Stream.Stream<Uint8Array, ReadFailure>,
  name: string,
  readError: (cause: unknown) => InputError
) =>
  Effect.gen(function* readBoundedText() {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const parts: string[] = [];
    let size = 0;
    yield* source.pipe(
      Stream.mapError((error) => readError(error.cause ?? error)),
      Stream.runForEach((chunk) => {
        size += chunk.byteLength;

        if (size > MAX_INPUT_BYTES) {
          return Effect.fail(
            new InputError({ message: `${name} exceeds the 16 MiB limit.` })
          );
        }

        return Effect.try({
          catch: invalidEncoding(name),
          try: () => parts.push(decoder.decode(chunk, { stream: true })),
        });
      }),
      Effect.catchDefect((cause) => Effect.fail(readError(cause)))
    );
    parts.push(
      yield* Effect.try({
        catch: invalidEncoding(name),
        try: () => decoder.decode(),
      })
    );

    return parts.join("");
  });

const readStdin = Effect.gen(function* readStandardInput() {
  const { stdin } = yield* Stdio;

  return yield* readBounded(stdin, "Standard input", stdinReadError);
});

const readFile = (file: string, format: InputFormat | "json") =>
  Effect.gen(function* readFigureFile() {
    const fs = yield* FileSystem;

    if (format === "ipynb") {
      return yield* readBounded(
        fs.stream(file),
        "Jupyter notebook",
        fileReadError
      );
    }

    return yield* fs
      .readFileString(file)
      .pipe(Effect.mapError((error) => fileReadError(error.cause ?? error)));
  });

/** Resolves each input's diagnostic URI and defers reading until after format validation. */
export const resolveInput = (
  file: string,
  inputFormat: Option.Option<InputFormat>,
  stdinFilename: Option.Option<string>
) => {
  if (file === "-" && Option.isSome(inputFormat)) {
    const format = inputFormat.value;

    return {
      isNotebook: format === "ipynb",
      read: readStdin.pipe(Effect.map((content) => ({ content, format }))),
      uri: Option.getOrElse(stdinFilename, () => `stdin.${format}`),
    };
  }

  const format = fileFormat(file);

  const read =
    format === null
      ? Effect.fail(
          new InputError({
            message:
              "Unsupported file extension. Expected .vl.json, .vg.json, .json, .ipynb, .html, .htm or .svg.",
          })
        )
      : readFile(file, format).pipe(
          Effect.map((content) => ({ content, format }))
        );

  return { isNotebook: format === "ipynb", read, uri: file };
};
