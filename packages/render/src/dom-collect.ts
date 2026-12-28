import type { LabelBox } from "@xvx/core";

import type { AuditScope, TextLookup } from "./dom-scope.ts";

export interface RotatedLabelBox extends LabelBox {
  readonly angleDeg: number;
  readonly corners?: readonly (readonly [number, number])[];
}

export interface TableCellSample {
  readonly fontVariantNumeric: string;
  readonly selector: string;
  readonly text: string;
  readonly textAlign: string;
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

interface RawLabelBox extends RotatedLabelBox {
  readonly paint: SvgPaint | null;
}

/** Browser-executed extractor for label boxes contained by the audit roots. */
export const collectLabelBoxes = (scope: AuditScope) => {
  const NON_RENDERED_CONTAINERS =
    "defs, clipPath, mask, marker, pattern, symbol";

  const MIN_ROTATED_DEG = 5;
  const boxes: RawLabelBox[] = [];

  const readRotatedCorners = (
    element: Element,
    ctm: DOMMatrix | null,
    angleDeg: number
  ) => {
    if (
      ctm === null ||
      !(element instanceof SVGGraphicsElement) ||
      angleDeg <= MIN_ROTATED_DEG ||
      angleDeg >= 180 - MIN_ROTATED_DEG
    ) {
      return null;
    }

    const bbox = element.getBBox();

    const rawCorners = [
      [bbox.x, bbox.y],
      [bbox.x + bbox.width, bbox.y],
      [bbox.x + bbox.width, bbox.y + bbox.height],
      [bbox.x, bbox.y + bbox.height],
    ] as const;

    return rawCorners.map(
      ([px, py]) =>
        [
          ctm.a * px + ctm.c * py + ctm.e,
          ctm.b * px + ctm.d * py + ctm.f,
        ] as const
    );
  };

  for (const element of scope.queryAll("svg text, th, caption, figcaption")) {
    const text = (element.textContent ?? "").trim();

    if (
      text.length === 0 ||
      !scope.isInRoots(element) ||
      element.closest(NON_RENDERED_CONTAINERS) !== null ||
      !element.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
      })
    ) {
      continue;
    }

    const rect = element.getBoundingClientRect();

    if (rect.width === 0 || rect.height === 0) {
      continue;
    }

    let paint: RawLabelBox["paint"] = null;

    if (element instanceof SVGElement) {
      const style = getComputedStyle(element);
      const rawFillOp = Number(style.fillOpacity);
      const rawStrokeOp = Number(style.strokeOpacity);

      paint = {
        fill: style.fill.trim(),
        fillOpacity: Number.isFinite(rawFillOp) ? rawFillOp : 1,
        stroke: style.stroke.trim(),
        strokeOpacity: Number.isFinite(rawStrokeOp) ? rawStrokeOp : 1,
        strokeWidth: Number(style.strokeWidth.replace("px", "")),
      };
    }

    const id = scope.selectorOf(element);

    const ctm =
      element instanceof SVGGraphicsElement ? element.getScreenCTM() : null;

    const angleDeg =
      ctm === null
        ? 0
        : Math.abs((Math.atan2(ctm.b, ctm.a) * 180) / Math.PI) % 180;

    const corners = readRotatedCorners(element, ctm, angleDeg);

    if (corners === null) {
      boxes.push({
        angleDeg,
        id,
        maxX: rect.right,
        maxY: rect.bottom,
        minX: rect.left,
        minY: rect.top,
        paint,
        text,
      });
    } else {
      boxes.push({
        angleDeg,
        corners,
        id,
        maxX: rect.right,
        maxY: rect.bottom,
        minX: rect.left,
        minY: rect.top,
        paint,
        text,
      });
    }
  }

  return boxes;
};

interface RawSvgText {
  readonly angleDeg: number;
  readonly fill: string;
  readonly fillOpacity: number;
  readonly fontSizePx: number;
  readonly fontWeight: number;
  readonly foregroundOpacity: number;
  readonly id: string;
  readonly maxY: number;
  readonly minY: number;
  readonly stroke: string;
  readonly strokeOpacity: number;
  readonly strokeWidth: number;
  readonly svgKey: string;
  readonly text: string;
  readonly textAnchor: string;
  readonly textIndex: number;
}

/** Browser-executed extractor for SVG text inside the audit roots; `textIndex` is document-wide so later evaluators resolve the same element. */
export const collectRawSvgTexts = (scope: AuditScope) => {
  const NON_RENDERED_CONTAINERS =
    "defs, clipPath, mask, marker, pattern, symbol";

  const samples: RawSvgText[] = [];

  const elements = [...scope.svgTexts.entries()].filter(([, element]) =>
    scope.isInRoots(element)
  );

  for (const [index, element] of elements) {
    const text = (element.textContent ?? "").trim();

    if (
      text.length === 0 ||
      element.closest(NON_RENDERED_CONTAINERS) !== null ||
      !element.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
      })
    ) {
      continue;
    }

    const rect = element.getBoundingClientRect();

    if (rect.width === 0 || rect.height === 0) {
      continue;
    }

    const style = getComputedStyle(element);
    const rawFillOpacity = Number(style.fillOpacity);
    const fillOpacity = Number.isFinite(rawFillOpacity) ? rawFillOpacity : 1;
    const rawStrokeOpacity = Number(style.strokeOpacity);

    const strokeOpacity = Number.isFinite(rawStrokeOpacity)
      ? rawStrokeOpacity
      : 1;

    let foregroundOpacity = fillOpacity;

    for (const ancestor of scope.boxAncestorsOf(element)) {
      const ancestorOpacity = Number(getComputedStyle(ancestor).opacity);

      if (Number.isFinite(ancestorOpacity)) {
        foregroundOpacity *= ancestorOpacity;
      }
    }

    const fontSize = Number(style.fontSize.replace("px", ""));
    const parsedWeight = Number(style.fontWeight);
    const fontWeight = Number.isFinite(parsedWeight) ? parsedWeight : 400;

    const ctm =
      element instanceof SVGGraphicsElement ? element.getScreenCTM() : null;

    const angleDeg =
      ctm === null
        ? 0
        : Math.abs((Math.atan2(ctm.b, ctm.a) * 180) / Math.PI) % 180;

    const ownerSvg = element.closest("svg");
    const svgIndex = ownerSvg === null ? -1 : scope.svgs.indexOf(ownerSvg);

    const id = scope.selectorOf(element);

    samples.push({
      angleDeg,
      fill: style.fill.trim(),
      fillOpacity,
      fontSizePx: fontSize > 0 ? fontSize : 12,
      fontWeight,
      foregroundOpacity,
      id,
      maxY: rect.bottom + window.scrollY,
      minY: rect.top + window.scrollY,
      stroke: style.stroke.trim(),
      strokeOpacity,
      strokeWidth: Number(style.strokeWidth.replace("px", "")),
      svgKey: `svg:${svgIndex}`,
      text,
      textAnchor: style.textAnchor.trim(),
      textIndex: index,
    });
  }

  return samples;
};

/** Browser-executed evaluator that walks each SVG text sample up to the document root for background layers. */
export const collectHtmlAncestorLayers = ({ indices, scope }: TextLookup) =>
  indices.map((textIndex) => {
    const element = scope.svgTexts[textIndex] ?? null;

    if (element === null) {
      return null;
    }

    const htmlLayers: string[] = [];

    for (const ancestor of scope.boxAncestorsOf(element)) {
      const style = getComputedStyle(ancestor);

      if (style.backgroundImage !== "none") {
        return null;
      }

      const bg = style.backgroundColor;

      if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") {
        htmlLayers.unshift(bg);
      }
    }

    return htmlLayers;
  });

/** Browser-executed extractor for visible table cells contained by the audit roots. */
export const collectTableCells = (scope: AuditScope) => {
  const cells: TableCellSample[] = [];

  for (const element of scope.queryAll("table td")) {
    if (
      !scope.isInRoots(element) ||
      !element.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
      })
    ) {
      continue;
    }

    const style = getComputedStyle(element);

    const selector = scope.selectorOf(element);

    cells.push({
      fontVariantNumeric: style.fontVariantNumeric,
      selector,
      text: (element.textContent ?? "").trim(),
      textAlign: style.textAlign,
    });
  }

  return cells;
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
