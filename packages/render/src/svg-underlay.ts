import { getColorAlpha, isTransparentColor } from "@xvx/core";

import type { ScreenBox, TextLookup } from "./dom-scope.ts";

export interface RawPaintHit {
  readonly color: string;
  readonly opacity: number;
  readonly uncertain: boolean;
}

export interface RawSvgSurfaceEvaluation {
  readonly hidden: boolean;
  readonly overlayByPoint: readonly (readonly RawPaintHit[])[];
  readonly uncertain: boolean;
  readonly underlayByPoint: readonly (readonly RawPaintHit[])[];
}

export type UnderlayEvaluation =
  | { readonly fill: string; readonly kind: "solid" }
  | { readonly kind: "hidden" }
  | { readonly kind: "none" }
  | { readonly kind: "unresolved" };

/** Browser-executed evaluator for SVG text clipping, multi-point underlay paint, occlusion, and cross-SVG overlap. */
export const collectSvgUnderlayCandidates = ({
  indices,
  scope,
}: TextLookup) => {
  const CLIP_URL = /^url\(["']?#(?<clipId>[^"')]+)["']?\)$/u;
  const NON_RENDERED = "defs, clipPath, mask, marker, pattern, symbol";
  const GEOMETRY = "rect, circle, ellipse, polygon, polyline, path, line";
  const CLEAR = new Set(["", "none", "rgba(0, 0, 0, 0)", "transparent"]);
  const DET_EPSILON = 1e-12;

  const SAMPLE_RATIOS = [
    [0.5, 0.5],
    [0.15, 0.25],
    [0.85, 0.25],
    [0.15, 0.75],
    [0.85, 0.75],
  ] as const;

  const isInvertible = (ctm: DOMMatrix | null): ctm is DOMMatrix =>
    ctm !== null &&
    Number.isFinite(ctm.a * ctm.d - ctm.b * ctm.c) &&
    Math.abs(ctm.a * ctm.d - ctm.b * ctm.c) > DET_EPSILON;

  // Gap: elementsFromPoint honors clip-path but returns nothing outside the viewport and skips pointer-events: none, so resolve userSpaceOnUse url(#id) geometry via native isPointInFill and return uncertain for transformed or even-odd clip forms. https://www.w3.org/TR/cssom-view-1/#dom-document-elementsfrompoint
  const evaluateClipPath = (
    ancestor: Element,
    clipValue: string,
    ownerSvg: SVGSVGElement,
    screenPoint: DOMPoint
  ) => {
    const clipId = CLIP_URL.exec(clipValue.trim())?.groups?.["clipId"];

    const clipEl =
      clipId === undefined
        ? null
        : (ownerSvg.querySelector(`#${CSS.escape(clipId)}`) ??
          scope.findById(ownerSvg, clipId));

    const ancestorCtm =
      ancestor instanceof SVGGraphicsElement ? ancestor.getScreenCTM() : null;

    if (
      clipEl === null ||
      clipEl.tagName.toLowerCase() !== "clippath" ||
      clipEl.getAttribute("clipPathUnits") === "objectBoundingBox" ||
      clipEl.hasAttribute("transform") ||
      getComputedStyle(clipEl).transform !== "none" ||
      !isInvertible(ancestorCtm)
    ) {
      return "uncertain" as const;
    }

    const basePoint = screenPoint.matrixTransform(ancestorCtm.inverse());
    let sawUncertain = false;

    for (const child of clipEl.children) {
      if (
        !(child instanceof SVGGeometryElement) ||
        child.getAttribute("clip-rule") === "evenodd" ||
        getComputedStyle(child).clipRule === "evenodd"
      ) {
        sawUncertain = true;
        continue;
      }

      // WARNING: SVGTransformList.consolidate() rewrites the caller's transform attribute, so multiply the matrices instead.
      let matrix = new DOMMatrix();

      for (let i = 0; i < child.transform.baseVal.length; i += 1) {
        matrix = matrix.multiply(child.transform.baseVal.getItem(i).matrix);
      }

      if (
        isInvertible(matrix) &&
        child.isPointInFill(basePoint.matrixTransform(matrix.inverse()))
      ) {
        return "inside" as const;
      }
    }

    return sawUncertain ? ("uncertain" as const) : ("outside" as const);
  };

  const inspectAncestors = (
    candidate: Element,
    ownerSvg: SVGSVGElement,
    screenPoint: DOMPoint
  ) => {
    let effectiveOpacity = 1;
    let clippedUncertain = false;

    for (const ancestor of scope.boxAncestorsOf(candidate)) {
      const style = getComputedStyle(ancestor);
      const op = Number(style.opacity);

      if (Number.isFinite(op)) {
        effectiveOpacity *= op;
      }

      if (
        style.filter !== "none" ||
        style.mixBlendMode !== "normal" ||
        (style.maskImage !== "" && style.maskImage !== "none")
      ) {
        clippedUncertain = true;
      }

      if (style.clipPath && style.clipPath !== "none") {
        const result = evaluateClipPath(
          ancestor,
          style.clipPath,
          ownerSvg,
          screenPoint
        );

        if (result === "outside") {
          return {
            clippedOut: true,
            clippedUncertain: false,
            effectiveOpacity,
          };
        }

        clippedUncertain ||= result === "uncertain";
      }
    }

    return { clippedOut: false, clippedUncertain, effectiveOpacity };
  };

  const samplePointsFor = (element: Element, clipped: ScreenBox) => {
    const ctm =
      element instanceof SVGGraphicsElement ? element.getScreenCTM() : null;

    if (element instanceof SVGGraphicsElement && isInvertible(ctm)) {
      const { height, width, x, y } = element.getBBox();
      const points: DOMPoint[] = [];

      for (const [rx, ry] of SAMPLE_RATIOS) {
        const pt = new DOMPoint(
          x + width * rx,
          y + height * ry
        ).matrixTransform(ctm);

        if (
          pt.x >= clipped.left &&
          pt.x <= clipped.right &&
          pt.y >= clipped.top &&
          pt.y <= clipped.bottom
        ) {
          points.push(pt);
        }
      }

      if (points.length > 0) {
        return points;
      }
    }

    const width = clipped.right - clipped.left;
    const height = clipped.bottom - clipped.top;

    return SAMPLE_RATIOS.map(
      ([rx, ry]) =>
        new DOMPoint(clipped.left + width * rx, clipped.top + height * ry)
    );
  };

  const hasOverlappingOtherSvg = (
    ownerSvg: SVGSVGElement,
    clipped: ScreenBox
  ) => {
    for (const otherSvg of scope.svgs) {
      const rect = otherSvg.getBoundingClientRect();

      if (
        otherSvg === ownerSvg ||
        !scope.isVisible(otherSvg) ||
        rect.right <= clipped.left ||
        rect.left >= clipped.right ||
        rect.bottom <= clipped.top ||
        rect.top >= clipped.bottom
      ) {
        continue;
      }

      const { backgroundColor, backgroundImage } = getComputedStyle(otherSvg);

      if (backgroundImage !== "none" || !CLEAR.has(backgroundColor)) {
        return true;
      }

      for (const node of otherSvg.querySelectorAll(`${GEOMETRY}, image, use`)) {
        const box = node.getBoundingClientRect();

        if (
          !ownerSvg.contains(node) &&
          node.closest(NON_RENDERED) === null &&
          scope.isVisible(node) &&
          box.right > clipped.left &&
          box.left < clipped.right &&
          box.bottom > clipped.top &&
          box.top < clipped.bottom
        ) {
          return true;
        }
      }
    }

    return false;
  };

  const readGeometryPaint = (style: CSSStyleDeclaration) => {
    const fill = style.fill.trim();
    const stroke = style.stroke.trim();
    const rawFill = Number(style.fillOpacity);
    const rawStroke = Number(style.strokeOpacity);
    const fillOp = Number.isFinite(rawFill) ? rawFill : 1;
    const strokeOp = Number.isFinite(rawStroke) ? rawStroke : 1;

    return {
      fill,
      fillOp,
      hasFill: !CLEAR.has(fill) && fillOp > 0,
      hasStroke:
        !CLEAR.has(stroke) &&
        strokeOp > 0 &&
        Number(style.strokeWidth.replace("px", "")) > 0,
      stroke,
      strokeOp,
    };
  };

  const recordBoxHits = (
    candidate: Element,
    ownerSvg: SVGSVGElement,
    activePoints: readonly DOMPoint[],
    buckets: RawPaintHit[][]
  ) => {
    const box = candidate.getBoundingClientRect();

    if (box.width <= 0 || box.height <= 0) {
      return;
    }

    for (const [index, pt] of activePoints.entries()) {
      if (
        pt.x >= box.left &&
        pt.x <= box.right &&
        pt.y >= box.top &&
        pt.y <= box.bottom &&
        !inspectAncestors(candidate, ownerSvg, pt).clippedOut
      ) {
        buckets[index]?.unshift({ color: "", opacity: 1, uncertain: true });
      }
    }
  };

  const recordGeometryHits = (
    candidate: SVGGeometryElement,
    ownerSvg: SVGSVGElement,
    activePoints: readonly DOMPoint[],
    buckets: RawPaintHit[][]
  ) => {
    const paint = readGeometryPaint(getComputedStyle(candidate));
    const ctm = candidate.getScreenCTM();

    if ((!paint.hasFill && !paint.hasStroke) || !isInvertible(ctm)) {
      return;
    }

    const inverseCtm = ctm.inverse();

    for (const [index, pt] of activePoints.entries()) {
      const local = pt.matrixTransform(inverseCtm);
      const hitFill = paint.hasFill && candidate.isPointInFill(local);
      const hitStroke = paint.hasStroke && candidate.isPointInStroke(local);

      if (!hitFill && !hitStroke) {
        continue;
      }

      const ancestor = inspectAncestors(candidate, ownerSvg, pt);

      if (!ancestor.clippedOut) {
        buckets[index]?.unshift({
          color: hitFill ? paint.fill : paint.stroke,
          opacity:
            (hitFill ? paint.fillOp : paint.strokeOp) *
            ancestor.effectiveOpacity,
          uncertain:
            (hitFill && hitStroke && paint.fill !== paint.stroke) ||
            ancestor.clippedUncertain,
        });
      }
    }
  };

  const evaluateText = (textIndex: number) => {
    const element = textIndex < 0 ? null : (scope.svgTexts[textIndex] ?? null);
    const ownerSvg = element?.closest("svg") ?? null;

    if (element === null || ownerSvg === null) {
      return {
        hidden: false,
        overlayByPoint: [],
        uncertain: false,
        underlayByPoint: [],
      } satisfies RawSvgSurfaceEvaluation;
    }

    const clipped = scope.clipRect(
      element,
      element.getBoundingClientRect(),
      false
    );

    const activePoints: DOMPoint[] = [];

    let uncertain =
      clipped !== null && hasOverlappingOtherSvg(ownerSvg, clipped);

    if (clipped !== null) {
      for (const pt of samplePointsFor(element, clipped)) {
        const textState = inspectAncestors(element, ownerSvg, pt);

        if (!textState.clippedOut) {
          uncertain ||= textState.clippedUncertain;
          activePoints.push(pt);
        }
      }
    }

    if (activePoints.length === 0) {
      return {
        hidden: true,
        overlayByPoint: [],
        uncertain: false,
        underlayByPoint: [],
      } satisfies RawSvgSurfaceEvaluation;
    }

    const underlayByPoint: RawPaintHit[][] = activePoints.map(() => []);
    const overlayByPoint: RawPaintHit[][] = activePoints.map(() => []);
    let afterElement = false;

    for (const candidate of ownerSvg.querySelectorAll(
      `${GEOMETRY}, image, use, text`
    )) {
      if (candidate === element) {
        afterElement = true;
        continue;
      }

      if (
        candidate.tagName.toLowerCase() === "text" ||
        candidate.closest(NON_RENDERED) !== null ||
        !scope.isVisible(candidate)
      ) {
        continue;
      }

      const buckets = afterElement ? overlayByPoint : underlayByPoint;

      if (candidate instanceof SVGGeometryElement) {
        recordGeometryHits(candidate, ownerSvg, activePoints, buckets);
      } else {
        recordBoxHits(candidate, ownerSvg, activePoints, buckets);
      }
    }

    return {
      hidden: false,
      overlayByPoint,
      uncertain,
      underlayByPoint,
    } satisfies RawSvgSurfaceEvaluation;
  };

  return indices.map(evaluateText);
};

const resolvePointPaint = (hits: readonly RawPaintHit[]) => {
  for (const hit of hits) {
    if (hit.uncertain) {
      return { kind: "unresolved" as const };
    }

    if (hit.opacity <= 0 || isTransparentColor(hit.color)) {
      continue;
    }

    const alpha = getColorAlpha(hit.color);

    return alpha !== null && alpha >= 1 && hit.opacity >= 1
      ? { fill: hit.color, kind: "solid" as const }
      : { kind: "unresolved" as const };
  }

  return { kind: "none" as const };
};

/** Resolves multi-point SVG underlay and overlay evaluations into solid paint, none, hidden, or unresolved. */
export const resolveUnderlayPaint = (evaluation: RawSvgSurfaceEvaluation) => {
  if (evaluation.hidden) {
    return { kind: "hidden" as const } satisfies UnderlayEvaluation;
  }

  if (evaluation.underlayByPoint.length === 0) {
    return (
      evaluation.uncertain
        ? { kind: "unresolved" as const }
        : { kind: "none" as const }
    ) satisfies UnderlayEvaluation;
  }

  const overlayKinds = evaluation.overlayByPoint.map(
    (hits) => resolvePointPaint(hits).kind
  );

  if (overlayKinds.every((kind) => kind === "solid")) {
    return { kind: "hidden" as const } satisfies UnderlayEvaluation;
  }

  if (evaluation.uncertain || overlayKinds.some((kind) => kind !== "none")) {
    return { kind: "unresolved" as const } satisfies UnderlayEvaluation;
  }

  const pointResults = evaluation.underlayByPoint.map(resolvePointPaint);
  const [first] = pointResults;

  if (
    first === undefined ||
    pointResults.some(
      (result) =>
        result.kind === "unresolved" ||
        result.kind !== first.kind ||
        (result.kind === "solid" &&
          first.kind === "solid" &&
          result.fill !== first.fill)
    )
  ) {
    return { kind: "unresolved" as const } satisfies UnderlayEvaluation;
  }

  return first satisfies UnderlayEvaluation;
};
