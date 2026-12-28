import { Data, Runtime } from "effect";
import type { CliError } from "effect/cli";

/** Invalid CLI invocation; usage has already been written to stderr. */
export class UsageError extends Data.TaggedError("UsageError")<{
  readonly cause: CliError.ShowHelp;
}> {
  override readonly [Runtime.errorExitCode] = 2;
  override readonly [Runtime.errorReported] = false;

  override get message() {
    return `The command line has ${this.cause.errors.length} errors`;
  }
}
