import { Data, Runtime } from "effect";

/** Signals blocking lint failures with exit code 1 after diagnostics are printed. */
export class LintFailedError extends Data.TaggedError("LintFailedError")<{
  readonly errorCount: number;
}> {
  override readonly [Runtime.errorExitCode] = 1;
  override readonly [Runtime.errorReported] = false;

  override get message() {
    return `${this.errorCount} blocking figure lint error(s) found`;
  }
}
