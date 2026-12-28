#!/usr/bin/env bun
import { BunServices } from "@effect/platform-bun";
import { runMain } from "@effect/platform-bun/BunRuntime";
import { Cause, Effect, Layer, Logger, Runtime } from "effect";
import { Command } from "effect/cli";

import { version } from "../package.json" with { type: "json" };
import { xvxCommand } from "./cli/main.ts";
import { usageToStderr } from "./cli/output.ts";
import { UsageError } from "./cli/usage-error.ts";

xvxCommand.pipe(
  Command.run({ version }),
  Effect.catchTag("ShowHelp", (help) =>
    help.errors.length > 0
      ? Effect.fail(new UsageError({ cause: help }))
      : Effect.void
  ),
  Effect.onError((cause) =>
    Cause.hasInterruptsOnly(cause) ||
    !Runtime.getErrorReported(Cause.squash(cause))
      ? Effect.void
      : Effect.logError(cause)
  ),
  Effect.provide(
    Layer.mergeAll(
      BunServices.layer,
      usageToStderr,
      Layer.succeed(Logger.LogToStderr, true)
    )
  ),
  runMain({ disableErrorReporting: true })
);
