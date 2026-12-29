import type { Diagnostic } from "@xvx/core";
import { Duration, Effect } from "effect";
import type { Frame, JSHandle, Page } from "playwright";

import { RenderLintError } from "./render-error.ts";

const RESTORE_TIMEOUT = Duration.seconds(1);

const detachCallerAxe = () => {
  const descriptor = Object.getOwnPropertyDescriptor(window, "axe");

  const value: unknown =
    descriptor?.configurable === false ? window.axe : undefined;

  const deleted = Reflect.deleteProperty(window, "axe");
  let isLocked = false;

  if (!deleted) {
    const probe = {};
    isLocked = !Reflect.set(window, "axe", probe) || window.axe !== probe;

    if (!isLocked) {
      Reflect.set(window, "axe", undefined);
    }
  }

  return { descriptor, isLocked, value };
};

const restoreCallerAxe = ({
  descriptor,
  isLocked,
  value,
}: ReturnType<typeof detachCallerAxe>) => {
  if (isLocked) {
    return;
  }

  Reflect.deleteProperty(window, "axe");

  if (descriptor?.configurable === true) {
    Object.defineProperty(window, "axe", descriptor);
  } else if (descriptor !== undefined) {
    Reflect.set(window, "axe", value);
  }
};

export type DetachedHandle = JSHandle<ReturnType<typeof detachCallerAxe>>;

export interface DetachedFrame {
  readonly frame: Frame;
  readonly handle: Promise<DetachedHandle | null>;
}

// Gap: a frame keeps its last viewport size after its iframe is hidden or collapsed, so only the owner elements up to the page show whether it is rendered. https://playwright.dev/docs/api/class-frame#frame-frame-element
export const hasRenderedOwners = async (frame: Frame): Promise<boolean> => {
  const parent = frame.parentFrame();

  if (parent === null) {
    return true;
  }

  const owner = await frame.frameElement();

  try {
    const box = await owner.boundingBox();

    if (box === null || box.width <= 0 || box.height <= 0) {
      return false;
    }
  } finally {
    await owner.dispose();
  }

  return await hasRenderedOwners(parent);
};

/** Starts detaching `window.axe` on the target frame and (for a `Page`) every child frame without blocking acquisition. */
export const detachTargetFrames = (page: Page | null, mainFrame: Frame) => {
  const main: DetachedFrame = {
    frame: mainFrame,
    handle: mainFrame.evaluateHandle(detachCallerAxe),
  };

  const children: DetachedFrame[] =
    page === null
      ? []
      : page
          .frames()
          .filter((child) => child !== mainFrame)
          .map((child) => ({
            frame: child,
            handle: child.evaluateHandle(detachCallerAxe).catch(() => null),
          }));

  return { children, main };
};

/** Restores a previously detached `window.axe` handle with a bounded timeout. */
export const restoreFrameAxe = ({ frame, handle }: DetachedFrame) =>
  Effect.tryPromise({
    catch: (cause) =>
      cause instanceof RenderLintError
        ? cause
        : new RenderLintError({ cause, stage: "axe" }),
    try: async () => {
      const callerAxe = await handle;

      if (callerAxe === null) {
        return;
      }

      try {
        await frame.evaluate(restoreCallerAxe, callerAxe);
      } finally {
        await callerAxe.dispose();
      }
    },
  }).pipe(
    Effect.interruptible,
    Effect.timeoutOption(RESTORE_TIMEOUT),
    Effect.ignore
  );

const describeLockedChild = async (
  child: Frame,
  mainFrame: Frame,
  rootSelector?: string
) => {
  if (!(await hasRenderedOwners(child))) {
    return null;
  }

  let topFrame = child;

  while (
    topFrame.parentFrame() !== null &&
    topFrame.parentFrame() !== mainFrame
  ) {
    const parent = topFrame.parentFrame();

    if (parent === null) {
      break;
    }

    topFrame = parent;
  }

  const owner = await topFrame.frameElement();

  try {
    return await owner.evaluate((iframe: Element, selector) => {
      if (
        iframe.closest('[aria-hidden="true" i]') !== null ||
        !iframe.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        })
      ) {
        return null;
      }

      if (selector !== undefined) {
        const roots = [...document.querySelectorAll(selector)];

        if (!roots.some((root) => root.contains(iframe))) {
          return null;
        }
      }

      const id = iframe.getAttribute("id");

      return id !== null && id.length > 0 ? `#${CSS.escape(id)}` : "iframe";
    }, rootSelector);
  } finally {
    await owner.dispose();
  }
};

/** Finds in-scope rendered child frames whose `window.axe` is locked so Page audits report coverage gaps instead of silent success. */
export const findLockedChildSelectors = (
  children: readonly DetachedFrame[],
  mainFrame: Frame,
  rootSelector?: string
) =>
  Effect.forEach(
    children,
    ({ frame: child, handle }) =>
      Effect.promise(async () => {
        const callerAxe = await handle;

        if (callerAxe === null) {
          return null;
        }

        const locked = await callerAxe
          .evaluate(({ isLocked }) => isLocked)
          .catch(() => false);

        if (!locked) {
          return null;
        }

        return await describeLockedChild(child, mainFrame, rootSelector).catch(
          () => null
        );
      }),
    { concurrency: "unbounded" }
  ).pipe(
    Effect.map((items) =>
      items.filter((selector): selector is string => selector !== null)
    )
  );

/** Builds `a11y/frame-tested` cantTell diagnostics for locked child frames not already reported by axe-core. */
export const lockedChildDiagnostics = (
  selectors: readonly string[],
  existing: readonly Diagnostic[],
  uri: string
) => {
  const reported = new Set(
    existing.flatMap((item) =>
      item.ruleId === "a11y/frame-tested" &&
      item.location.selector !== undefined
        ? [item.location.selector]
        : []
    )
  );

  return selectors.flatMap((selector) =>
    reported.has(selector)
      ? []
      : [
          {
            citation: "W3C WCAG 2.2 / Chartability",
            fix: "Audit this child frame directly or allow window.axe to be configured during the audit.",
            location: { selector, uri },
            message:
              "Child frame locks window.axe and could not be audited during the page run.",
            outcome: "cantTell",
            ruleId: "a11y/frame-tested",
            severity: "note",
            why: "Locked child frames cannot be verified by page-level axe-core injection.",
          } satisfies Diagnostic,
        ]
  );
};
