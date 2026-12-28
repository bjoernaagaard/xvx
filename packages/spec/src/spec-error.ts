import { Data, Runtime } from "effect";

/** Compilation or lint failure with a redacted cause safe for CLI and SARIF output. */
export class SpecLintError extends Data.TaggedError("SpecLintError")<{
  readonly cause: string;
  readonly stage:
    | "compile"
    | "evaluate"
    | "spectral"
    | "limits"
    | "scheme"
    | "canvas";
}> {
  override readonly [Runtime.errorExitCode] = 3;

  override get message() {
    return `Spec lint failed during ${this.stage}`;
  }
}
