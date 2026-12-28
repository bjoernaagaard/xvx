import { getColorAlpha, isTransparentColor } from "@xvx/core";

import type { TextLookup } from "./dom-scope.ts";

export interface RawUnderlayCandidate {
  readonly clippedUncertain: boolean;
  readonly effectiveOpacity: number;
  readonly fill: string;
  readonly fillOpacity: number;
  readonly tag: string;
}

/** Browser-executed evaluator that finds painted SVG geometry and media elements behind each SVG text sample. */
export const collectSvgUnderlayCandidates = ({
  indices,
  scope,
}: TextLookup) => {
  const CLIP_URL_PATTERN = /^url\(["']?#(?<clipId>[^"')]+)["']?\)$/u;

  const NON_RENDERED_CONTAINERS =
    "defs, clipPath, mask, marker, pattern, symbol";

  const GEOMETRY_SELECTOR = "rect, circle, ellipse, polygon, polyline, path";
  const DET_EPSILON = 1e-12;

  const isInvertible = (ctm: DOMMatrix | null): ctm is DOMMatrix => {
    if (ctm === null) {
      return false;
    }

    const det = ctm.a * ctm.d - ctm.b * ctm.c;

    return Number.isFinite(det) && Math.abs(det) > DET_EPSILON;
  };

  const evaluateClipChild = (child: Element, basePoint: DOMPoint) => {
    if (
      !(child instanceof SVGGeometryElement) ||
      child.getAttribute("clip-rule") === "evenodd" ||
      getComputedStyle(child).clipRule === "evenodd"
    ) {
      return "uncertain" as const;
    }

    // WARNING: SVGTransformList.consolidate() rewrites the caller's transform attribute, so multiply the matrices instead.
    const transforms = child.transform.baseVal;
    let localMatrix = new DOMMatrix();

    for (let index = 0; index < transforms.length; index += 1) {
      localMatrix = localMatrix.multiply(transforms.getItem(index).matrix);
    }

    if (!isInvertible(localMatrix)) {
      return "outside" as const;
    }

    return child.isPointInFill(basePoint.matrixTransform(localMatrix.inverse()))
      ? ("inside" as const)
      : ("outside" as const);
  };

  // Gap: elementsFromPoint honors clip-path but returns nothing outside the viewport and skips pointer-events: none, so resolve userSpaceOnUse url(#id) geometry via native isPointInFill and return uncertain for transformed or even-odd clip forms. https://www.w3.org/TR/cssom-view-1/#dom-document-elementsfrompoint
  const evaluateClipPath = (
    ancestor: Element,
    clipValue: string,
    ownerSvg: SVGSVGElement,
    screenPoint: DOMPoint
  ) => {
    const match = CLIP_URL_PATTERN.exec(clipValue.trim());
    const clipId = match?.groups?.["clipId"];

    if (clipId === undefined) {
      return "uncertain" as const;
    }

    const clipEl =
      ownerSvg.querySelector(`#${CSS.escape(clipId)}`) ??
      scope.findById(ownerSvg, clipId);

    if (
      clipEl === null ||
      clipEl.tagName.toLowerCase() !== "clippath" ||
      clipEl.getAttribute("clipPathUnits") === "objectBoundingBox" ||
      clipEl.hasAttribute("transform") ||
      getComputedStyle(clipEl).transform !== "none"
    ) {
      return "uncertain" as const;
    }

    const ancestorCtm =
      ancestor instanceof SVGGraphicsElement ? ancestor.getScreenCTM() : null;

    if (!isInvertible(ancestorCtm)) {
      return "uncertain" as const;
    }

    const basePoint = screenPoint.matrixTransform(ancestorCtm.inverse());
    const children = [...clipEl.children];

    if (children.length === 0) {
      return "outside" as const;
    }

    let sawUncertainChild = false;

    for (const child of children) {
      const childResult = evaluateClipChild(child, basePoint);

      if (childResult === "inside") {
        return "inside" as const;
      }

      if (childResult === "uncertain") {
        sawUncertainChild = true;
      }
    }

    return sawUncertainChild ? ("uncertain" as const) : ("outside" as const);
  };

  const inspectAncestors = (
    candidate: Element,
    ownerSvg: SVGSVGElement,
    screenPoint: DOMPoint
  ) => {
    let effectiveOpacity = 1;
    let clippedUncertain = false;

    for (const ancestor of scope.boxAncestorsOf(candidate)) {
      const ancestorStyle = getComputedStyle(ancestor);
      const op = Number(ancestorStyle.opacity);

      if (Number.isFinite(op)) {
        effectiveOpacity *= op;
      }

      const clipValue = ancestorStyle.clipPath;

      if (clipValue && clipValue !== "none") {
        const clipResult = evaluateClipPath(
          ancestor,
          clipValue,
          ownerSvg,
          screenPoint
        );

        if (clipResult === "outside") {
          return {
            clippedOut: true,
            clippedUncertain: false,
            effectiveOpacity,
          };
        }

        if (clipResult === "uncertain") {
          clippedUncertain = true;
        }
      }
    }

    return { clippedOut: false, clippedUncertain, effectiveOpacity };
  };

  return indices.map((textIndex) => {
    const element = scope.svgTexts[textIndex] ?? null;
    const ownerSvg = element?.closest("svg") ?? null;

    if (element === null || ownerSvg === null) {
      return [] satisfies RawUnderlayCandidate[];
    }

    const rect = element.getBoundingClientRect();

    const screenPoint = new DOMPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2
    );

    const behind: RawUnderlayCandidate[] = [];

    for (const candidate of ownerSvg.querySelectorAll(
      `${GEOMETRY_SELECTOR}, image, use, text`
    )) {
      if (candidate === element) {
        break;
      }

      const tag = candidate.tagName.toLowerCase();

      if (
        tag === "text" ||
        candidate.closest(NON_RENDERED_CONTAINERS) !== null ||
        !candidate.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        })
      ) {
        continue;
      }

      let containsCenter = false;

      if (candidate instanceof SVGGeometryElement) {
        const ctm = candidate.getScreenCTM();

        if (isInvertible(ctm)) {
          containsCenter = candidate.isPointInFill(
            screenPoint.matrixTransform(ctm.inverse())
          );
        }
      } else {
        const box = candidate.getBoundingClientRect();

        containsCenter =
          box.width > 0 &&
          box.height > 0 &&
          screenPoint.x >= box.left &&
          screenPoint.x <= box.right &&
          screenPoint.y >= box.top &&
          screenPoint.y <= box.bottom;
      }

      if (!containsCenter) {
        continue;
      }

      const ancestorState = inspectAncestors(candidate, ownerSvg, screenPoint);

      if (ancestorState.clippedOut) {
        continue;
      }

      const style = getComputedStyle(candidate);

      behind.unshift({
        clippedUncertain: ancestorState.clippedUncertain,
        effectiveOpacity: ancestorState.effectiveOpacity,
        fill: style.fill.trim(),
        fillOpacity: Number(style.fillOpacity),
        tag,
      });
    }

    return behind;
  });
};

/** Resolves the topmost painted SVG underlay behind a text label into solid, none, or unresolved paint. */
export const resolveUnderlayPaint = (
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
