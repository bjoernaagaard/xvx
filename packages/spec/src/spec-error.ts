import { Data, Runtime } from "effect";

/** Failure during declarative figure spec compilation or linting. */
export class SpecLintError extends Data.TaggedError("SpecLintError")<{
  readonly cause: unknown;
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
