import { onTestFinished, test } from "bun:test";

import { Effect } from "effect";
import type { Scope } from "effect";
import { TestClock } from "effect/testing";

export const TEST_START_MS = Date.UTC(2026, 11, 28, 0);

const contextualTest = test.extend({});

/** Runs `body` in its own scope with a virtual clock starting at `TEST_START_MS`. */
export const effectTest = <Failure>(
  name: string,
  body: Effect.Effect<void, Failure, Scope.Scope>
) => {
  contextualTest(name, async ({ signal }) => {
    const running = Effect.runPromise(
      TestClock.setTime(TEST_START_MS).pipe(
        Effect.andThen(body),
        Effect.scoped,
        Effect.provide(TestClock.layer())
      ),
      { signal }
    );

    onTestFinished(async () => {
      await running.catch(() => null);
    });

    await running;
  });
};
