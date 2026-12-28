import { isTransparentColor } from "@xvx/core";
import type { LabelBox } from "@xvx/core";
import type { Page } from "playwright";

import {
  collectSvgUnderlayCandidates,
  resolveUnderlayPaint,
} from "./svg-underlay.ts";

export interface RotatedLabelBox extends LabelBox {
  readonly angleDeg: number;
  readonly corners?: readonly (readonly [number, number])[];
}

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

export interface TableCellSample {
  readonly fontVariantNumeric: string;
  readonly selector: string;
  readonly text: string;
  readonly textAlign: string;
}

export interface OverflowMetrics {
  readonly clientWidth: number;
  readonly scrollWidth: number;
}

declare global {
  interface Window {
    readonly axe?: {
      readonly setup?: (node?: Document | Element) => void;
      readonly teardown?: () => void;
      readonly utils?: {
        readonly getSelector?: (node: Element) => string;
      };
    };
  }
}

interface RawLabelBox extends RotatedLabelBox {
  readonly paint: {
    readonly fill: string;
    readonly fillOpacity: number;
    readonly stroke: string;
    readonly strokeOpacity: number;
    readonly strokeWidth: number;
  } | null;
}

const collectLabelBoxes = () => {
  const NON_RENDERED_CONTAINERS =
    "defs, clipPath, mask, marker, pattern, symbol";

  const MIN_ROTATED_DEG = 5;
  const getSelector = window.axe?.utils?.getSelector;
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

  for (const element of document.querySelectorAll(
    "svg text, th, caption, figcaption"
  )) {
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

    const id =
      getSelector === undefined
        ? element.tagName.toLowerCase()
        : getSelector(element);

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

const collectRawSvgTexts = () => {
  const NON_RENDERED_CONTAINERS =
    "defs, clipPath, mask, marker, pattern, symbol";

  const getSelector = window.axe?.utils?.getSelector;
  const samples: RawSvgText[] = [];
  const allSvgs = [...document.querySelectorAll("svg")];
  const elements = [...document.querySelectorAll("svg text")];

  for (const [index, element] of elements.entries()) {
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
    let ancestor: Element | null = element;

    while (ancestor !== null) {
      const ancestorOpacity = Number(getComputedStyle(ancestor).opacity);

      if (Number.isFinite(ancestorOpacity)) {
        foregroundOpacity *= ancestorOpacity;
      }

      ancestor = ancestor.parentElement;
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
    const svgIndex = ownerSvg === null ? -1 : allSvgs.indexOf(ownerSvg);

    const id = getSelector
      ? getSelector(element)
      : element.tagName.toLowerCase();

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

const collectHtmlAncestorLayers = (indices: readonly number[]) => {
  const allTexts = [...document.querySelectorAll("svg text")];

  return indices.map((textIndex) => {
    const element = allTexts[textIndex] ?? null;

    if (element === null) {
      return null;
    }

    const htmlLayers: string[] = [];
    let ancestor: Element | null = element;

    while (ancestor !== null) {
      const style = getComputedStyle(ancestor);

      if (style.backgroundImage !== "none") {
        return null;
      }

      const bg = style.backgroundColor;

      if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") {
        htmlLayers.unshift(bg);
      }

      ancestor = ancestor.parentElement;
    }

    return htmlLayers;
  });
};

const collectTableCells = () => {
  const getSelector = window.axe?.utils?.getSelector;
  const cells: TableCellSample[] = [];

  for (const element of document.querySelectorAll("table td")) {
    if (
      !element.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
      })
    ) {
      continue;
    }

    const style = getComputedStyle(element);

    const selector =
      getSelector === undefined
        ? element.tagName.toLowerCase()
        : getSelector(element);

    cells.push({
      fontVariantNumeric: style.fontVariantNumeric,
      selector,
      text: (element.textContent ?? "").trim(),
      textAlign: style.textAlign,
    });
  }

  return cells;
};

const collectOverflow = () =>
  ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }) satisfies OverflowMetrics;

const hasVisibleStrokePaint = (
  stroke: string,
  strokeWidth: number,
  strokeOpacity: number
) => !isTransparentColor(stroke) && strokeWidth > 0 && strokeOpacity > 0;

const hasVisibleSvgPaint = (
  fill: string,
  fillOpacity: number,
  stroke: string,
  strokeWidth: number,
  strokeOpacity: number
) =>
  (!isTransparentColor(fill) && fillOpacity > 0) ||
  hasVisibleStrokePaint(stroke, strokeWidth, strokeOpacity);

/** Extracts rendered layout, SVG typography, table styling, and overflow metrics from a Playwright page (after axe-core injection). */
export const inspectRenderedDom = async (page: Page) => {
  await page.evaluate(() => {
    window.axe?.setup?.(document);
  });

  try {
    const rawBoxes = await page.evaluate(collectLabelBoxes);

    const boxes: RotatedLabelBox[] = rawBoxes.filter(
      (box) =>
        box.paint === null ||
        hasVisibleSvgPaint(
          box.paint.fill,
          box.paint.fillOpacity,
          box.paint.stroke,
          box.paint.strokeWidth,
          box.paint.strokeOpacity
        )
    );

    const allRawTexts = await page.evaluate(collectRawSvgTexts);

    const rawTexts = allRawTexts.filter((sample) =>
      hasVisibleSvgPaint(
        sample.fill,
        sample.fillOpacity,
        sample.stroke,
        sample.strokeWidth,
        sample.strokeOpacity
      )
    );

    const textIndices = rawTexts.map((item) => item.textIndex);

    const ancestorLayers = await page.evaluate(
      collectHtmlAncestorLayers,
      textIndices
    );

    const underlayCandidates = await page.evaluate(
      collectSvgUnderlayCandidates,
      textIndices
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
        hasStroke: hasVisibleStrokePaint(
          sample.stroke,
          sample.strokeWidth,
          sample.strokeOpacity
        ),
        id: sample.id,
        maxY: sample.maxY,
        minY: sample.minY,
        svgKey: sample.svgKey,
        text: sample.text,
        textAnchor: sample.textAnchor,
      };
    });

    const tableCells = await page.evaluate(collectTableCells);
    const overflow = await page.evaluate(collectOverflow);

    return { boxes, overflow, svgTexts, tableCells };
  } finally {
    await page.evaluate(() => {
      window.axe?.teardown?.();
    });
  }
};
