import type { LabelBox } from "@xvx/core";

import type { AuditScope, SvgTextTargetRect } from "./dom-scope.ts";

export type { TableCellSample } from "./table-collect.ts";

export { collectTableText } from "./table-collect.ts";

export interface RotatedLabelBox extends LabelBox {
  readonly angleDeg: number;
  readonly corners?: readonly (readonly [number, number])[];
  readonly elementKey: string;
  readonly labelText: string;
  readonly selector: string;
}

export interface OverflowMetrics {
  readonly clientWidth: number;
  readonly scrollWidth: number;
  readonly selector: string;
}

export interface SvgPaint {
  readonly fill: string;
  readonly fillOpacity: number;
  readonly stroke: string;
  readonly strokeOpacity: number;
  readonly strokeWidth: number;
}

export interface RawSvgTextRun extends SvgPaint {
  readonly angleDeg: number;
  readonly centerX: number;
  readonly centerY: number;
  readonly corners?: readonly (readonly [number, number])[];
  readonly elementIndex: number;
  readonly elementKey: string;
  readonly fontSizePx: number;
  readonly fontWeight: number;
  readonly foregroundOpacity: number;
  readonly id: string;
  readonly inTickGroup: boolean;
  readonly labelText: string;
  readonly maxY: number;
  readonly minY: number;
  readonly rect: SvgTextTargetRect;
  readonly signedAngleDeg: number;
  readonly compoundUse: boolean;
  readonly svgKey: string;
  readonly text: string;
  readonly textAnchor: string;
}

/** Browser-executed extractor for visible SVG text runs (`<text>`, `<tspan>`, and `<use>` referencing `<text>`), with screen-scaled font size, exact rotated corners, and per-run bounds. */
export const collectRawSvgTextRuns = (scope: AuditScope) => {
  const NON_RENDERED = "defs, clipPath, mask, marker, pattern, symbol";
  const VISIBILITY = { opacityProperty: true, visibilityProperty: true };
  const MIN_ROTATED_DEG = 0.5;
  const TICK_GROUP = ".xtick, .tick, .role-axis-label";

  const INHERITED_PROPS = [
    "fill",
    "fill-opacity",
    "stroke",
    "stroke-opacity",
    "stroke-width",
    "font-size",
    "font-weight",
    "text-anchor",
  ] as const;

  const runs: RawSvgTextRun[] = [];

  const toCorners = (
    bbox: DOMRect,
    ctm: DOMMatrix | null,
    angleDeg: number
  ) => {
    if (
      ctm === null ||
      angleDeg <= MIN_ROTATED_DEG ||
      angleDeg >= 180 - MIN_ROTATED_DEG
    ) {
      return null;
    }

    const rawCorners = [
      [bbox.x, bbox.y],
      [bbox.x + bbox.width, bbox.y],
      [bbox.x + bbox.width, bbox.y + bbox.height],
      [bbox.x, bbox.y + bbox.height],
    ] as const;

    return rawCorners.map(([px, py]) => {
      const { x, y } = new DOMPoint(px, py).matrixTransform(ctm);

      return [x, y] as const;
    });
  };

  const ancestorOpacityOf = (element: Element, baseOpacity: number) => {
    let opacity = baseOpacity;

    for (const ancestor of scope.boxAncestorsOf(element)) {
      const value = Number(getComputedStyle(ancestor).opacity);

      if (Number.isFinite(value)) {
        opacity *= value;
      }
    }

    return opacity;
  };

  const isSetInTarget = (node: Element, target: Element, property: string) => {
    const outer = target.parentElement;

    return (
      outer === null ||
      getComputedStyle(node).getPropertyValue(property) !==
        getComputedStyle(outer).getPropertyValue(property) ||
      scope
        .ancestorsOf(node)
        .some(
          (ancestor) =>
            target.contains(ancestor) &&
            (ancestor.hasAttribute(property) ||
              (ancestor instanceof SVGElement &&
                ancestor.style.getPropertyValue(property) !== ""))
        )
    );
  };

  const readInheritedStyle = (
    node: Element,
    useEl: SVGUseElement | null,
    useTarget: Element | null
  ) => {
    const nodeStyle = getComputedStyle(node);
    const useStyle = useEl === null ? null : getComputedStyle(useEl);

    const readProp = (prop: (typeof INHERITED_PROPS)[number]) =>
      useStyle === null ||
      useTarget === null ||
      isSetInTarget(node, useTarget, prop)
        ? nodeStyle.getPropertyValue(prop)
        : useStyle.getPropertyValue(prop);

    const rawFillOp = Number(readProp("fill-opacity"));
    const rawStrokeOp = Number(readProp("stroke-opacity"));
    const rawFontSize = Number(readProp("font-size").replace("px", ""));
    const rawWeight = Number(readProp("font-weight"));
    const rawStrokeW = Number(readProp("stroke-width").replace("px", ""));

    return {
      fill: readProp("fill").trim(),
      fillOpacity: Number.isFinite(rawFillOp) ? rawFillOp : 1,
      fontSize: rawFontSize > 0 ? rawFontSize : 12,
      fontWeight: Number.isFinite(rawWeight) ? rawWeight : 400,
      stroke: readProp("stroke").trim(),
      strokeOpacity: Number.isFinite(rawStrokeOp) ? rawStrokeOp : 1,
      strokeWidth: Number.isFinite(rawStrokeW) ? rawStrokeW : 0,
      textAnchor: readProp("text-anchor").trim(),
    };
  };

  const collectTextPaintRuns = (textEl: SVGTextContentElement) => {
    const items: {
      readonly host: Element;
      readonly rect: DOMRect;
      readonly text: string;
    }[] = [];

    if (textEl.querySelector("tspan") === null) {
      const text = (textEl.textContent ?? "").trim();
      const rect = textEl.getBoundingClientRect();

      if (text.length > 0 && rect.width > 0 && rect.height > 0) {
        items.push({ host: textEl, rect, text });
      }

      return items;
    }

    const walker = document.createTreeWalker(textEl, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();

    while (node !== null) {
      const text = (node.textContent ?? "").trim();
      const host = node.parentElement;

      if (
        text.length > 0 &&
        host !== null &&
        host.checkVisibility(VISIBILITY)
      ) {
        const range = document.createRange();
        range.selectNodeContents(node);
        const rangeRect = range.getBoundingClientRect();

        const rect =
          rangeRect.width > 0 && rangeRect.height > 0
            ? rangeRect
            : host.getBoundingClientRect();

        if (rect.width > 0 && rect.height > 0) {
          items.push({ host, rect, text });
        }
      }

      node = walker.nextNode();
    }

    return items;
  };

  const sliceToRoot = (node: Element, root: Element) => {
    const ancestors = scope.ancestorsOf(node);
    const stopIndex = ancestors.indexOf(root);

    return stopIndex === -1 ? ancestors : ancestors.slice(0, stopIndex + 1);
  };

  const localTransformChain = (node: Element, root: Element) => {
    let matrix = new DOMMatrix();

    for (const el of sliceToRoot(node, root).toReversed()) {
      if (el instanceof SVGGraphicsElement) {
        const transforms = el.transform.baseVal;

        for (let i = 0; i < transforms.length; i += 1) {
          matrix = matrix.multiply(transforms.getItem(i).matrix);
        }
      }
    }

    return matrix;
  };

  const targetOpacityOf = (node: Element, root: Element) => {
    let opacity = 1;

    for (const el of sliceToRoot(node, root)) {
      const value = Number(getComputedStyle(el).opacity);

      if (Number.isFinite(value)) {
        opacity *= value;
      }
    }

    return opacity;
  };

  const pushRun = (
    hostEl: Element,
    geometryEl: Element,
    elementIndex: number,
    styleSource: Element,
    useEl: SVGUseElement | null,
    useTarget: Element | null,
    rect: DOMRect,
    text: string,
    labelText: string,
    useBBoxCorners: boolean
  ) => {
    const ownerSvg = hostEl.closest("svg");
    const svgIndex = ownerSvg === null ? -1 : scope.svgs.indexOf(ownerSvg);
    const style = readInheritedStyle(styleSource, useEl, useTarget);

    const baseCtm =
      geometryEl instanceof SVGGraphicsElement
        ? geometryEl.getScreenCTM()
        : null;

    const ctm =
      baseCtm !== null && useEl !== null && useTarget !== null
        ? DOMMatrix.fromMatrix(baseCtm).multiply(
            localTransformChain(styleSource, useTarget)
          )
        : baseCtm;

    const signedAngleDeg =
      ctm === null ? 0 : (Math.atan2(ctm.b, ctm.a) * 180) / Math.PI;

    const angleDeg = Math.abs(signedAngleDeg) % 180;

    const rawScale =
      ctm === null
        ? 1
        : Math.min(Math.hypot(ctm.a, ctm.b), Math.hypot(ctm.c, ctm.d));

    const scale = rawScale > 0 ? rawScale : 1;

    const corners =
      useBBoxCorners && geometryEl instanceof SVGGraphicsElement
        ? toCorners(geometryEl.getBBox(), baseCtm, angleDeg)
        : null;

    const baseOpacity =
      useTarget === null
        ? style.fillOpacity
        : style.fillOpacity * targetOpacityOf(styleSource, useTarget);

    const effectiveOpacity = ancestorOpacityOf(
      useEl ?? styleSource,
      baseOpacity
    );

    const base: RawSvgTextRun = {
      angleDeg,
      centerX: (rect.left + rect.right) / 2,
      compoundUse:
        useTarget !== null && !(useTarget instanceof SVGTextContentElement),
      centerY: (rect.top + rect.bottom) / 2 + window.scrollY,
      elementIndex,
      elementKey: `svg:${elementIndex}`,
      fill: style.fill,
      fillOpacity: style.fillOpacity,
      fontSizePx: style.fontSize * scale,
      fontWeight: style.fontWeight,
      foregroundOpacity: effectiveOpacity,
      id: scope.selectorOf(hostEl),
      inTickGroup: hostEl.closest(TICK_GROUP) !== null,
      labelText,
      maxY: rect.bottom + window.scrollY,
      minY: rect.top + window.scrollY,
      rect: {
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        top: rect.top,
      },
      signedAngleDeg,
      stroke: style.stroke,
      strokeOpacity: style.strokeOpacity,
      strokeWidth: style.strokeWidth,
      svgKey: `svg:${svgIndex}`,
      text,
      textAnchor: style.textAnchor,
    };

    runs.push(corners === null ? base : { ...base, corners });
  };

  const inspectUseElement = (element: SVGUseElement, index: number) => {
    const href = element.href.baseVal;

    const target = href.startsWith("#")
      ? scope.findById(element, href.slice(1))
      : null;

    if (target === null) {
      return;
    }

    const useRect = element.getBoundingClientRect();

    if (useRect.width <= 0 || useRect.height <= 0) {
      return;
    }

    const textTargets =
      target instanceof SVGTextContentElement
        ? [target]
        : [...target.querySelectorAll("text")].filter(
            (child): child is SVGTextElement => child instanceof SVGTextElement
          );

    for (const textTarget of textTargets) {
      const text = (textTarget.textContent ?? "").trim();

      if (text.length === 0) {
        continue;
      }

      const firstTspan = textTarget.querySelector("tspan");

      const styleSource =
        firstTspan !== null && (firstTspan.textContent ?? "").trim() === text
          ? firstTspan
          : textTarget;

      pushRun(
        element,
        element,
        index,
        styleSource,
        element,
        target,
        useRect,
        text,
        text,
        true
      );
    }
  };

  const inspectTextElement = (
    element: SVGTextContentElement,
    index: number
  ) => {
    const fullText = (element.textContent ?? "").trim();

    if (fullText.length === 0) {
      return;
    }

    const textRuns = collectTextPaintRuns(element);
    const singleRun = textRuns.length === 1;

    for (const run of textRuns) {
      pushRun(
        element,
        singleRun ? element : run.host,
        index,
        run.host,
        null,
        null,
        run.rect,
        run.text,
        singleRun ? fullText : run.text,
        singleRun || run.host instanceof SVGTSpanElement
      );
    }
  };

  for (const [index, element] of scope.svgTexts.entries()) {
    if (
      !scope.isInRoots(element) ||
      element.closest(NON_RENDERED) !== null ||
      !element.checkVisibility(VISIBILITY)
    ) {
      continue;
    }

    if (element instanceof SVGUseElement) {
      inspectUseElement(element, index);
    } else if (element instanceof SVGTextContentElement) {
      inspectTextElement(element, index);
    }
  }

  return runs;
};

/** Browser-executed extractor for the horizontal extent of each audit root. */
export const collectOverflow = (scope: AuditScope) =>
  scope.roots.map(
    (root) =>
      ({
        clientWidth: root.clientWidth,
        scrollWidth: root.scrollWidth,
        selector: scope.selectorOf(root),
      }) satisfies OverflowMetrics
  );
