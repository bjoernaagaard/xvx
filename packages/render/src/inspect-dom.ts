import { getColorAlpha, isTransparentColor } from "@xvx/core";
import type { Frame } from "playwright";

import { resolveAuditRoots } from "./audit-roots.ts";
import {
  collectOverflow,
  collectRawSvgTextRuns,
  collectTableText,
} from "./dom-collect.ts";
import type { RotatedLabelBox, SvgPaint } from "./dom-collect.ts";
import { createAuditScope } from "./dom-scope.ts";
import type { SamplePaint } from "./dom-scope.ts";
import { collectFigureCandidates } from "./figure-checks.ts";
import { collectSvgSurfaceStates } from "./svg-underlay.ts";

const resolvePaintStack = (paints: readonly SamplePaint[]) => {
  const layers: string[] = [];
  let uncertain = false;

  for (const { color, opacity, overlay, css } of paints) {
    if (opacity === 0) {
      continue;
    }

    const alpha = color === null ? null : getColorAlpha(color);

    if (alpha === 0) {
      continue;
    }

    if (overlay) {
      if (alpha === 1 && opacity === 1) {
        return "hidden" as const;
      }

      uncertain = true;
      continue;
    }

    if (
      uncertain ||
      color === null ||
      alpha === null ||
      opacity !== 1 ||
      (!css && alpha < 1)
    ) {
      return null;
    }

    layers.unshift(color);

    if (alpha === 1) {
      break;
    }
  }

  return uncertain ? null : layers;
};

const visibleBackground = (samples: readonly (readonly SamplePaint[])[]) => {
  const layers = samples
    .values()
    .map(resolvePaintStack)
    .filter((stack) => stack !== "hidden")
    .toArray();

  const [first] = layers;

  if (first === undefined || first === null) {
    return first;
  }

  return layers.every(
    (stack) =>
      stack !== null &&
      stack.length === first.length &&
      stack.every((color, index) => color === first[index])
  )
    ? first
    : null;
};

export interface SvgTextSample {
  readonly angleDeg: number;
  readonly backgroundLayers: readonly string[] | null;
  readonly centerX: number;
  readonly centerY: number;
  readonly fill: string;
  readonly fontSizePx: number;
  readonly fontWeight: number;
  readonly foregroundOpacity: number;
  readonly hasStroke: boolean;
  readonly id: string;
  readonly inTickGroup: boolean;
  readonly maxY: number;
  readonly minY: number;
  readonly signedAngleDeg: number;
  readonly svgKey: string;
  readonly text: string;
  readonly textAnchor: string;
}

const hasVisibleStrokePaint = ({
  stroke,
  strokeOpacity,
  strokeWidth,
}: SvgPaint) =>
  !isTransparentColor(stroke) && strokeWidth > 0 && strokeOpacity > 0;

const hasVisibleSvgPaint = (paint: SvgPaint) =>
  (!isTransparentColor(paint.fill) && paint.fillOpacity > 0) ||
  hasVisibleStrokePaint(paint);

/** Extracts rendered layout, SVG typography, table styling, uninspectable figures, and overflow metrics inside the audit roots of a Playwright frame (after axe-core injection). Once `signal` aborts, it leaves `window.axe` alone because the caller's may be back. */
export const inspectRenderedDom = async (
  frame: Frame,
  signal: AbortSignal,
  rootSelector?: string
) => {
  const roots = await resolveAuditRoots(frame, rootSelector);
  signal.throwIfAborted();
  const scope = await frame.evaluateHandle(createAuditScope, roots);
  await roots.dispose();
  signal.throwIfAborted();

  await frame.evaluate(() => {
    window.axe?.setup?.(document);
  });

  try {
    const allSvgRuns = await frame.evaluate(collectRawSvgTextRuns, scope);
    const paintedRuns = allSvgRuns.filter((run) => hasVisibleSvgPaint(run));

    const surfaceStates = await frame.evaluate(collectSvgSurfaceStates, {
      scope,
      targets: paintedRuns.map(
        ({ elementIndex, rect, corners, compoundUse }) => ({
          elementIndex,
          rect,
          compoundUse,
          corners,
        })
      ),
    });

    const visibleRuns = paintedRuns.flatMap((run, index) => {
      const backgroundLayers = visibleBackground(surfaceStates[index] ?? []);

      return backgroundLayers === undefined ? [] : [{ run, backgroundLayers }];
    });

    const svgTexts: SvgTextSample[] = visibleRuns.map(
      ({ run, backgroundLayers }) => ({
        angleDeg: run.angleDeg,
        backgroundLayers,
        centerX: run.centerX,
        centerY: run.centerY,
        fill: run.fill,
        fontSizePx: run.fontSizePx,
        fontWeight: run.fontWeight,
        foregroundOpacity: run.foregroundOpacity,
        hasStroke: hasVisibleStrokePaint(run),
        id: run.id,
        inTickGroup: run.inTickGroup,
        maxY: run.maxY,
        minY: run.minY,
        signedAngleDeg: run.signedAngleDeg,
        svgKey: run.svgKey,
        text: run.text,
        textAnchor: run.textAnchor,
      })
    );

    const svgBoxes: RotatedLabelBox[] = visibleRuns.map(({ run }, index) => {
      const base: RotatedLabelBox = {
        angleDeg: run.angleDeg,
        elementKey: run.elementKey,
        id: `${run.elementKey}:${index}`,
        labelText: run.labelText,
        maxX: run.rect.right,
        maxY: run.rect.bottom,
        minX: run.rect.left,
        minY: run.rect.top,
        selector: run.id,
        text: run.text,
      };

      return run.corners === undefined
        ? base
        : { ...base, corners: run.corners };
    });

    const { boxes: rawHtmlBoxes, cells: tableCells } = await frame.evaluate(
      collectTableText,
      scope
    );

    const htmlBoxes: RotatedLabelBox[] = rawHtmlBoxes.map((box) => ({
      ...box,
      angleDeg: 0,
    }));

    const boxes = [...svgBoxes, ...htmlBoxes];
    const overflow = await frame.evaluate(collectOverflow, scope);
    const candidates = await frame.evaluate(collectFigureCandidates, scope);
    const labelledSvgKeys = new Set(svgTexts.map((sample) => sample.svgKey));

    const uninspectableFigures = candidates.filter(
      ({ kind, pathPaints, svgKeys }) =>
        kind !== "outlined-svg" ||
        (pathPaints.some(hasVisibleSvgPaint) &&
          !svgKeys.some((key) => labelledSvgKeys.has(key)))
    );

    return { boxes, overflow, svgTexts, tableCells, uninspectableFigures };
  } finally {
    if (!signal.aborted) {
      await frame.evaluate(() => {
        window.axe?.teardown?.();
      });
    }

    await scope.dispose();
  }
};
