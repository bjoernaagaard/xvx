import type { Frame } from "playwright";

import { RenderLintError } from "./render-error.ts";

const queryRoots = (selector: string | undefined) => {
  if (selector === undefined) {
    return [document.documentElement];
  }

  try {
    return [...document.querySelectorAll(selector)];
  } catch {
    return null;
  }
};

/** Resolves the audited elements in the frame: the document element, or every match of `rootSelector`. Rejects with `RenderLintError` when the selector is empty, invalid, or unmatched. */
export const resolveAuditRoots = async (
  frame: Frame,
  rootSelector?: string
) => {
  if (rootSelector?.trim() === "") {
    throw new RenderLintError({
      cause: "rootSelector must not be empty",
      stage: "inspect",
    });
  }

  const matches = await frame.evaluateHandle(queryRoots, rootSelector);
  const count = await matches.evaluate((roots) => roots?.length ?? null);

  if (count === null || count === 0) {
    await matches.dispose();

    throw new RenderLintError({
      cause:
        count === null
          ? `rootSelector is not a valid CSS selector: ${rootSelector}`
          : `rootSelector matched no elements: ${rootSelector}`,
      stage: "inspect",
    });
  }

  const roots = await matches.evaluateHandle((elements) => elements ?? []);
  await matches.dispose();

  return roots;
};
