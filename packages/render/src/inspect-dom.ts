import { isTransparentColor } from "@xvx/core";
import type { Frame } from "playwright";

import { resolveAuditRoots } from "./audit-roots.ts";
import {
  collectHtmlAncestorLayers,
  collectLabelBoxes,
  collectOverflow,
  collectRawSvgTexts,
  collectTableCells,
} from "./dom-collect.ts";
import type { RotatedLabelBox, SvgPaint } from "./dom-collect.ts";
import { createAuditScope } from "./dom-scope.ts";
import { collectFigureCandidates } from "./figure-checks.ts";
import {
  collectSvgUnderlayCandidates,
  resolveUnderlayPaint,
} from "./svg-underlay.ts";

export interface SvgTextSample {
  readonly angleDeg: number;
  readonly backgroundLayers: readonly string[] | null;
  readonly cantTellReason: "mixed-tspan" | "use-instance" | null;
  readonly fill: string;
  readonly fontSizePx: number;
  readonly fontWeight: number;
  readonly foregroundOpacity: number;
  readonly hasStroke: boolean;
  readonly id: string;
  readonly maxY: number;
  readonly minY: number;
  readonly svgKey: string;
  readonly text: string;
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
    const rawBoxes = await frame.evaluate(collectLabelBoxes, scope);
    const allRawTexts = await frame.evaluate(collectRawSvgTexts, scope);

    const rawTexts = allRawTexts.filter(
      (sample) => sample.cantTellReason !== null || hasVisibleSvgPaint(sample)
    );

    const textIndices = rawTexts.map((item) => item.textIndex);

    const ancestorLayers = await frame.evaluate(collectHtmlAncestorLayers, {
      indices: textIndices,
      scope,
    });

    const underlayEvaluations = await frame.evaluate(
      collectSvgUnderlayCandidates,
      { indices: textIndices, scope }
    );

    const hiddenTextIndices = new Set<number>();
    const svgTexts: SvgTextSample[] = [];

    for (const [index, sample] of rawTexts.entries()) {
      const htmlLayers = ancestorLayers[index] ?? null;
      const rawUnderlay = underlayEvaluations[index];

      const underlay =
        sample.cantTellReason === "use-instance" || rawUnderlay === undefined
          ? ({ kind: "unresolved" } as const)
          : resolveUnderlayPaint(rawUnderlay);

      if (underlay.kind === "hidden") {
        if (sample.textIndex >= 0) {
          hiddenTextIndices.add(sample.textIndex);
        }

        continue;
      }

      let backgroundLayers: readonly string[] | null = htmlLayers;

      if (underlay.kind === "unresolved") {
        backgroundLayers = null;
      } else if (underlay.kind === "solid") {
        backgroundLayers =
          htmlLayers === null
            ? [underlay.fill]
            : [...htmlLayers, underlay.fill];
      }

      svgTexts.push({
        angleDeg: sample.angleDeg,
        backgroundLayers,
        cantTellReason: sample.cantTellReason,
        fill: sample.fill,
        fontSizePx: sample.fontSizePx,
        fontWeight: sample.fontWeight,
        foregroundOpacity: sample.foregroundOpacity,
        hasStroke: hasVisibleStrokePaint(sample),
        id: sample.id,
        maxY: sample.maxY,
        minY: sample.minY,
        svgKey: sample.svgKey,
        text: sample.text,
      });
    }

    const boxes: RotatedLabelBox[] = rawBoxes.filter(
      (box) =>
        (box.paint === null || hasVisibleSvgPaint(box.paint)) &&
        (box.textIndex === null || !hiddenTextIndices.has(box.textIndex))
    );

    const tableCells = await frame.evaluate(collectTableCells, scope);
    const overflow = await frame.evaluate(collectOverflow, scope);
    const candidates = await frame.evaluate(collectFigureCandidates, scope);

    const labelledSvgKeys = new Set(
      svgTexts.flatMap((sample) =>
        sample.cantTellReason === "use-instance" ? [] : [sample.svgKey]
      )
    );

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
