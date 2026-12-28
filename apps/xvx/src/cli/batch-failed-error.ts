import { Data, Runtime } from "effect";

/** Signals input or engine errors already reported on stderr. */
export class BatchFailedError extends Data.TaggedError("BatchFailedError")<{
  readonly count: number;
}> {
  override readonly [Runtime.errorExitCode] = 3;
  override readonly [Runtime.errorReported] = false;
}
