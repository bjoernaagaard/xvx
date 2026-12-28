import { isTransparentColor } from "@xvx/core";
import type { Page } from "playwright";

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

/** Extracts rendered layout, SVG typography, table styling, uninspectable figures, and overflow metrics inside the audit roots of a Playwright page (after axe-core injection). */
export const inspectRenderedDom = async (page: Page, rootSelector?: string) => {
  const roots = await resolveAuditRoots(page, rootSelector);
  const scope = await page.evaluateHandle(createAuditScope, roots);
  await roots.dispose();

  await page.evaluate(() => {
    window.axe?.setup?.(document);
  });

  try {
    const rawBoxes = await page.evaluate(collectLabelBoxes, scope);

    const boxes: RotatedLabelBox[] = rawBoxes.filter(
      (box) => box.paint === null || hasVisibleSvgPaint(box.paint)
    );

    const allRawTexts = await page.evaluate(collectRawSvgTexts, scope);

    const rawTexts = allRawTexts.filter((sample) => hasVisibleSvgPaint(sample));

    const textIndices = rawTexts.map((item) => item.textIndex);

    const ancestorLayers = await page.evaluate(collectHtmlAncestorLayers, {
      indices: textIndices,
      scope,
    });

    const underlayCandidates = await page.evaluate(
      collectSvgUnderlayCandidates,
      { indices: textIndices, scope }
    );

    const svgTexts: SvgTextSample[] = rawTexts.map((sample, index) => {
      const htmlLayers = ancestorLayers[index] ?? null;
      const underlay = resolveUnderlayPaint(underlayCandidates[index] ?? []);
      let backgroundLayers: readonly string[] | null = htmlLayers;

      if (underlay.kind === "unresolved") {
        backgroundLayers = null;
      } else if (underlay.kind === "solid") {
        backgroundLayers =
          htmlLayers === null
            ? [underlay.fill]
            : [...htmlLayers, underlay.fill];
      }

      return {
        angleDeg: sample.angleDeg,
        backgroundLayers,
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
        textAnchor: sample.textAnchor,
      };
    });

    const tableCells = await page.evaluate(collectTableCells, scope);
    const overflow = await page.evaluate(collectOverflow, scope);

    const candidates = await page.evaluate(collectFigureCandidates, scope);
    const labelledSvgKeys = new Set(rawTexts.map((sample) => sample.svgKey));

    const uninspectableFigures = candidates.filter(
      ({ kind, pathPaints, svgKeys }) =>
        kind !== "outlined-svg" ||
        (pathPaints.some(hasVisibleSvgPaint) &&
          !svgKeys.some((key) => labelledSvgKeys.has(key)))
    );

    return { boxes, overflow, svgTexts, tableCells, uninspectableFigures };
  } finally {
    await page.evaluate(() => {
      window.axe?.teardown?.();
    });
    await scope.dispose();
  }
};
