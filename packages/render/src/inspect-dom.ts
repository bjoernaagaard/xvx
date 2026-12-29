import { getColorAlpha, isTransparentColor } from "@xvx/core";
import type { Frame } from "playwright";

import { resolveAuditRoots } from "./audit-roots.ts";
import {
  collectHtmlAncestorLayers,
  collectHtmlLabelBoxes,
  collectOverflow,
  collectRawSvgTextRuns,
  collectTableCells,
} from "./dom-collect.ts";
import type { RotatedLabelBox, SvgPaint } from "./dom-collect.ts";
import { createAuditScope } from "./dom-scope.ts";
import type { RawUnderlayCandidate } from "./dom-scope.ts";
import { collectFigureCandidates } from "./figure-checks.ts";
import { collectSvgSurfaceStates } from "./svg-underlay.ts";

const resolveSinglePointUnderlay = (
  candidates: readonly RawUnderlayCandidate[]
) => {
  for (const candidate of candidates) {
    if (candidate.tag === "image" || candidate.tag === "use") {
      return { kind: "unresolved" as const };
    }

    if (
      isTransparentColor(candidate.fill) ||
      candidate.fillOpacity === 0 ||
      candidate.effectiveOpacity === 0
    ) {
      continue;
    }

    if (candidate.clippedUncertain) {
      return { kind: "unresolved" as const };
    }

    const alpha = getColorAlpha(candidate.fill);

    const isTranslucentOrPaintServer =
      alpha === null ||
      alpha < 1 ||
      candidate.fillOpacity < 1 ||
      candidate.effectiveOpacity < 1;

    return isTranslucentOrPaintServer
      ? { kind: "unresolved" as const }
      : { fill: candidate.fill, kind: "solid" as const };
  }

  return { kind: "none" as const };
};

const resolveUnderlayPaint = (
  samplePoints: readonly (readonly RawUnderlayCandidate[])[]
) => {
  if (samplePoints.length === 0) {
    return { kind: "none" as const };
  }

  const resolved = samplePoints.map(resolveSinglePointUnderlay);

  if (resolved.some((entry) => entry.kind === "unresolved")) {
    return { kind: "unresolved" as const };
  }

  const [first] = resolved;

  if (first === undefined) {
    return { kind: "none" as const };
  }

  const isUniform = resolved.every(
    (entry) =>
      entry.kind === first.kind &&
      (entry.kind !== "solid" ||
        (first.kind === "solid" && entry.fill === first.fill))
  );

  return isUniform ? first : { kind: "unresolved" as const };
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
      targets: paintedRuns.map(({ elementIndex, rect }) => ({
        elementIndex,
        rect,
      })),
    });

    const visibleRuns = paintedRuns.flatMap((run, index) => {
      const surface = surfaceStates[index];

      return surface === undefined || surface.hidden ? [] : [{ run, surface }];
    });

    const ancestorLayers = await frame.evaluate(collectHtmlAncestorLayers, {
      indices: visibleRuns.map(({ run }) => run.elementIndex),
      scope,
    });

    const svgTexts: SvgTextSample[] = visibleRuns.map(
      ({ run, surface }, index) => {
        const htmlLayers = ancestorLayers[index] ?? null;
        const underlay = resolveUnderlayPaint(surface.samplePoints);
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
        };
      }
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

    const rawHtmlBoxes = await frame.evaluate(collectHtmlLabelBoxes, scope);

    const htmlBoxes: RotatedLabelBox[] = rawHtmlBoxes.map((box) => ({
      ...box,
      angleDeg: 0,
    }));

    const boxes = [...svgBoxes, ...htmlBoxes];
    const tableCells = await frame.evaluate(collectTableCells, scope);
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
