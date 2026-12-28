import { Data, Runtime } from "effect";

/** Failure during browser-rendered figure inspection. */
export class RenderLintError extends Data.TaggedError("RenderLintError")<{
  readonly cause: unknown;
  readonly stage: "axe" | "inspect" | "launch" | "load" | "timeout";
}> {
  override readonly [Runtime.errorExitCode] = 3;

  override get message() {
    return `Render lint failed during ${this.stage}`;
  }
}
