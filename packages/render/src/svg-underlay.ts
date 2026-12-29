import type {
  RawSurfaceInspection,
  RawUnderlayCandidate,
  SurfaceLookup,
  SvgTextTargetRect,
} from "./dom-scope.ts";

/** Browser-executed evaluator that resolves clip visibility, cross-SVG/stroked underlays, and later opaque occlusion across multiple points of each SVG text run. */
export const collectSvgSurfaceStates = ({ scope, targets }: SurfaceLookup) => {
  const CLIP_URL_PATTERN = /^url\(["']?#(?<clipId>[^"')]+)["']?\)$/u;
  const NON_RENDERED = "defs, clipPath, mask, marker, pattern, symbol";

  const GEOMETRY_SELECTOR =
    "rect, circle, ellipse, polygon, polyline, path, line";

  const DET_EPSILON = 1e-12;
  const SAMPLE_FRACTIONS = [0.12, 0.32, 0.5, 0.68, 0.88] as const;
  const RGBA_ALPHA = /rgba\([^,]+,[^,]+,[^,]+,\s*(?<alpha>[\d.]+)\s*\)/u;

  const docOrder = new Map<Element, number>();
  let orderCounter = 0;

  for (const el of scope.queryAll("*")) {
    docOrder.set(el, orderCounter);
    orderCounter += 1;
  }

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
    const clipId = CLIP_URL_PATTERN.exec(clipValue.trim())?.groups?.["clipId"];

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

    let sawUncertain = false;

    for (const child of children) {
      const childResult = evaluateClipChild(child, basePoint);

      if (childResult === "inside") {
        return "inside" as const;
      }

      if (childResult === "uncertain") {
        sawUncertain = true;
      }
    }

    return sawUncertain ? ("uncertain" as const) : ("outside" as const);
  };

  const clipRectByOverflow = (element: Element, initial: SvgTextTargetRect) => {
    let { bottom, left, right, top } = initial;

    for (const ancestor of scope.boxAncestorsOf(element).slice(1)) {
      const style = getComputedStyle(ancestor);

      const isRoot =
        ancestor === document.documentElement || ancestor === document.body;

      const rootClips =
        style.overflowX === "hidden" ||
        style.overflowX === "clip" ||
        style.overflowY === "hidden" ||
        style.overflowY === "clip";

      if (
        (isRoot && !rootClips) ||
        (style.overflowX === "visible" && style.overflowY === "visible")
      ) {
        continue;
      }

      const box = ancestor.getBoundingClientRect();

      if (style.overflowX !== "visible") {
        left = Math.max(left, box.left);
        right = Math.min(right, box.right);
      }

      if (style.overflowY !== "visible") {
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
      }

      if (right <= left || bottom <= top) {
        return null;
      }
    }

    return { bottom, left, right, top };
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

  const pointInOverflow = (element: Element, pt: DOMPoint) =>
    clipRectByOverflow(element, {
      bottom: pt.y + 0.01,
      left: pt.x,
      right: pt.x + 0.01,
      top: pt.y,
    }) !== null;

  const paintedCandidates = scope.svgs.flatMap((svg) => {
    if (
      !(svg instanceof SVGSVGElement) ||
      svg.closest(NON_RENDERED) !== null ||
      !svg.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    ) {
      return [];
    }

    const svgStyle = getComputedStyle(svg);

    const svgRect =
      svgStyle.overflowX === "visible" && svgStyle.overflowY === "visible"
        ? null
        : svg.getBoundingClientRect();

    const items: {
      readonly box: DOMRect;
      readonly ctmInverse: DOMMatrix | null;
      readonly element: Element;
      readonly fill: string;
      readonly fillOpacity: number;
      readonly order: number;
      readonly ownerSvg: SVGSVGElement;
      readonly stroke: string;
      readonly strokeOpacity: number;
      readonly strokeWidth: number;
      readonly tag: string;
    }[] = [];

    for (const candidate of svg.querySelectorAll(
      `${GEOMETRY_SELECTOR}, image, use`
    )) {
      if (
        candidate.closest(NON_RENDERED) !== null ||
        !candidate.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        })
      ) {
        continue;
      }

      const box = candidate.getBoundingClientRect();

      if (box.width === 0 && box.height === 0) {
        continue;
      }

      const style = getComputedStyle(candidate);

      const ctm =
        candidate instanceof SVGGeometryElement
          ? candidate.getScreenCTM()
          : null;

      items.push({
        box,
        ctmInverse: isInvertible(ctm) ? ctm.inverse() : null,
        element: candidate,
        fill: style.fill.trim(),
        fillOpacity: Number(style.fillOpacity),
        order: docOrder.get(candidate) ?? -1,
        ownerSvg: svg,
        stroke: style.stroke.trim(),
        strokeOpacity: Number(style.strokeOpacity),
        strokeWidth: Number(style.strokeWidth.replace("px", "")),
        tag: candidate.tagName.toLowerCase(),
      });
    }

    return [{ items, svg, svgRect }];
  });

  const hitPaintAt = (
    item: (typeof paintedCandidates)[number]["items"][number],
    pt: DOMPoint
  ) => {
    if (
      pt.x < item.box.left - 1 ||
      pt.x > item.box.right + 1 ||
      pt.y < item.box.top - 1 ||
      pt.y > item.box.bottom + 1
    ) {
      return null;
    }

    if (item.element instanceof SVGGeometryElement) {
      if (item.ctmInverse === null) {
        return null;
      }

      const localPt = pt.matrixTransform(item.ctmInverse);
      const hasFill = item.fill !== "none" && item.fill !== "";

      const hasStroke =
        item.stroke !== "none" &&
        item.stroke !== "" &&
        item.strokeWidth > 0 &&
        item.strokeOpacity > 0;

      const inStroke = hasStroke && item.element.isPointInStroke(localPt);
      const inFill = hasFill && item.element.isPointInFill(localPt);

      if (!inFill && !inStroke) {
        return null;
      }

      return inStroke
        ? { fill: item.stroke, fillOpacity: item.strokeOpacity }
        : { fill: item.fill, fillOpacity: item.fillOpacity };
    }

    return { fill: item.fill, fillOpacity: item.fillOpacity };
  };

  const isOpaqueOverlay = (
    tag: string,
    fill: string,
    fillOpacity: number,
    clippedUncertain: boolean,
    effectiveOpacity: number
  ) => {
    const isTransparentOrGrad =
      fill === "none" || fill === "transparent" || fill.startsWith("url(");

    if (
      tag === "image" ||
      tag === "use" ||
      clippedUncertain ||
      effectiveOpacity < 1 ||
      fillOpacity < 1 ||
      isTransparentOrGrad
    ) {
      return false;
    }

    const alpha = RGBA_ALPHA.exec(fill)?.groups?.["alpha"];

    return alpha === undefined || Number(alpha) >= 1;
  };

  const inspectGroupAt = (
    group: (typeof paintedCandidates)[number],
    element: Element,
    targetOrder: number,
    pt: DOMPoint,
    behind: RawUnderlayCandidate[]
  ) => {
    const r = group.svgRect;

    if (
      r !== null &&
      (pt.x < r.left || pt.x > r.right || pt.y < r.top || pt.y > r.bottom)
    ) {
      return false;
    }

    for (const item of group.items) {
      if (item.element === element || item.order < 0) {
        continue;
      }

      const isBefore = item.order < targetOrder;
      const isAfter = item.order > targetOrder;

      if (
        (!isBefore && !isAfter) ||
        (isBefore && item.element.contains(element)) ||
        (isAfter && element.contains(item.element))
      ) {
        continue;
      }

      const paint = hitPaintAt(item, pt);

      if (paint === null || !pointInOverflow(item.element, pt)) {
        continue;
      }

      const state = inspectAncestors(item.element, item.ownerSvg, pt);

      if (state.clippedOut) {
        continue;
      }

      if (isAfter) {
        if (
          isOpaqueOverlay(
            item.tag,
            paint.fill,
            paint.fillOpacity,
            state.clippedUncertain,
            state.effectiveOpacity
          )
        ) {
          return true;
        }

        continue;
      }

      behind.unshift({
        clippedUncertain: state.clippedUncertain,
        effectiveOpacity: state.effectiveOpacity,
        fill: paint.fill,
        fillOpacity: paint.fillOpacity,
        tag: item.tag,
      });
    }

    return false;
  };

  const emptyHidden: RawSurfaceInspection = { hidden: true, samplePoints: [] };

  return targets.map(({ elementIndex, rect }) => {
    const element = scope.svgTexts[elementIndex] ?? null;
    const ownerSvg = element?.closest("svg") ?? null;
    const targetOrder = element === null ? -1 : (docOrder.get(element) ?? -1);

    if (element === null || ownerSvg === null || targetOrder < 0) {
      return emptyHidden;
    }

    const clipped = clipRectByOverflow(element, rect);

    if (clipped === null) {
      return emptyHidden;
    }

    const cy = (clipped.top + clipped.bottom) / 2;
    const width = clipped.right - clipped.left;

    const visiblePoints = SAMPLE_FRACTIONS.flatMap((frac) => {
      const pt = new DOMPoint(clipped.left + width * frac, cy);

      return inspectAncestors(element, ownerSvg, pt).clippedOut ? [] : [pt];
    });

    if (visiblePoints.length === 0) {
      return emptyHidden;
    }

    const samplePoints: RawUnderlayCandidate[][] = [];

    for (const pt of visiblePoints) {
      const behind: RawUnderlayCandidate[] = [];
      let occluded = false;

      for (const group of paintedCandidates) {
        if (inspectGroupAt(group, element, targetOrder, pt, behind)) {
          occluded = true;
          break;
        }
      }

      if (!occluded) {
        samplePoints.push(behind);
      }
    }

    return {
      hidden: samplePoints.length === 0,
      samplePoints,
    } satisfies RawSurfaceInspection;
  });
};
