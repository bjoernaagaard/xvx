import { Data, Runtime } from "effect";

/** `issues` holds paths and codes, never a rejected value. */
export class SchemaDecodeError extends Data.TaggedError("SchemaDecodeError")<{
  readonly boundary: string;
  readonly issues: string;
}> {
  override readonly [Runtime.errorExitCode] = 3;

  override get message() {
    return `${this.boundary}: ${this.issues}`;
  }
}
