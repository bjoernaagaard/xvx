import type { LabelBox } from "@xvx/core";

import type { AuditScope, TextLookup } from "./dom-scope.ts";

export interface RotatedLabelBox extends LabelBox {
  readonly angleDeg: number;
  readonly corners: readonly (readonly [number, number])[] | null;
  readonly groupId: string | null;
  readonly selector: string;
  readonly textIndex: number | null;
}

export interface TableCellSample {
  readonly alignmentStatus: "not-right" | "right" | "uncertain";
  readonly hasTabularNums: boolean;
  readonly reportedAlign: string;
  readonly selector: string;
  readonly text: string;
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

interface RawSvgText extends SvgPaint {
  readonly angleDeg: number;
  readonly cantTellReason: "mixed-tspan" | "use-instance" | null;
  readonly fontSizePx: number;
  readonly fontWeight: number;
  readonly foregroundOpacity: number;
  readonly id: string;
  readonly maxY: number;
  readonly minY: number;
  readonly svgKey: string;
  readonly text: string;
  readonly textIndex: number;
}

/** Browser-executed extractor for label boxes contained by the audit roots. */
export const collectLabelBoxes = (scope: AuditScope) => {
  const NON_RENDERED = "defs, clipPath, mask, marker, pattern, symbol";
  const MIN_ROTATED_DEG = 0.5;
  const boxes: RawLabelBox[] = [];
  const textIndices = new Map(scope.svgTexts.map((el, idx) => [el, idx]));

  const pushSvgBox = (
    target: Element,
    selector: string,
    text: string,
    textIndex: number | null,
    groupId: string | null
  ) => {
    const raw = target.getBoundingClientRect();

    const clipped =
      raw.width > 0 && raw.height > 0
        ? scope.clipRect(target, raw, false)
        : null;

    if (clipped === null) {
      return;
    }

    const style = getComputedStyle(target);
    const fillOp = Number(style.fillOpacity);
    const strokeOp = Number(style.strokeOpacity);

    const ctm =
      target instanceof SVGGraphicsElement ? target.getScreenCTM() : null;

    const angleDeg =
      ctm === null
        ? 0
        : Math.abs((Math.atan2(ctm.b, ctm.a) * 180) / Math.PI) % 180;

    let corners: readonly (readonly [number, number])[] | null = null;

    if (
      ctm !== null &&
      target instanceof SVGGraphicsElement &&
      angleDeg > MIN_ROTATED_DEG &&
      angleDeg < 180 - MIN_ROTATED_DEG
    ) {
      const { height, width, x, y } = target.getBBox();

      const transform = (px: number, py: number) => {
        const pt = new DOMPoint(px, py).matrixTransform(ctm);

        return [pt.x, pt.y] as const;
      };

      corners = [
        transform(x, y),
        transform(x + width, y),
        transform(x + width, y + height),
        transform(x, y + height),
      ];
    }

    boxes.push({
      angleDeg,
      corners,
      groupId,
      id: `${selector}#${boxes.length}`,
      maxX: clipped.right,
      maxY: clipped.bottom,
      minX: clipped.left,
      minY: clipped.top,
      paint: {
        fill: style.fill.trim(),
        fillOpacity: Number.isFinite(fillOp) ? fillOp : 1,
        stroke: style.stroke.trim(),
        strokeOpacity: Number.isFinite(strokeOp) ? strokeOp : 1,
        strokeWidth: Number(style.strokeWidth.replace("px", "")),
      },
      selector,
      text,
      textIndex,
    });
  };

  const pushHtmlBox = (element: Element, selector: string) => {
    const { nodes, text } = scope.visibleTextOf(element);
    const range = document.createRange();

    const rects = nodes.flatMap((node) => {
      range.selectNodeContents(node);

      return [...range.getClientRects()].filter(
        (r) => r.width > 0 && r.height > 0
      );
    });

    const clipped =
      text.length > 0 && rects.length > 0
        ? scope.clipRect(
            element,
            {
              bottom: Math.max(...rects.map((r) => r.bottom)),
              left: Math.min(...rects.map((r) => r.left)),
              right: Math.max(...rects.map((r) => r.right)),
              top: Math.min(...rects.map((r) => r.top)),
            },
            true
          )
        : null;

    if (clipped !== null) {
      boxes.push({
        angleDeg: 0,
        corners: null,
        groupId: null,
        id: `${selector}#${boxes.length}`,
        maxX: clipped.right,
        maxY: clipped.bottom,
        minX: clipped.left,
        minY: clipped.top,
        paint: null,
        selector,
        text,
        textIndex: null,
      });
    }
  };

  for (const element of scope.queryAll("svg text, th, caption, figcaption")) {
    if (
      !scope.isInRoots(element) ||
      element.closest(NON_RENDERED) !== null ||
      !scope.isVisible(element)
    ) {
      continue;
    }

    const selector = scope.selectorOf(element);

    if (!(element instanceof SVGElement)) {
      pushHtmlBox(element, selector);
      continue;
    }

    const textIndex = textIndices.get(element) ?? null;
    const tspans = [...element.querySelectorAll("tspan")];

    const hasDirectText = [...element.childNodes].some(
      (n) =>
        n.nodeType === Node.TEXT_NODE && (n.nodeValue ?? "").trim().length > 0
    );

    if (tspans.length > 0 && !hasDirectText) {
      for (const tspan of tspans) {
        const spanText = (tspan.textContent ?? "").trim();

        if (
          spanText.length > 0 &&
          tspan.querySelector("tspan") === null &&
          scope.isVisible(tspan)
        ) {
          pushSvgBox(tspan, selector, spanText, textIndex, selector);
        }
      }
    } else {
      const { text } = scope.visibleTextOf(element, NON_RENDERED);

      if (text.length > 0) {
        pushSvgBox(element, selector, text, textIndex, null);
      }
    }
  }

  return boxes;
};

/** Browser-executed extractor for SVG text and `<use>`-referenced text inside audit roots. */
export const collectRawSvgTexts = (scope: AuditScope) => {
  const NON_RENDERED = "defs, clipPath, mask, marker, pattern, symbol";
  const samples: RawSvgText[] = [];

  const visibleSvgRect = (element: Element) => {
    const rect = element.getBoundingClientRect();

    return rect.width > 0 &&
      rect.height > 0 &&
      scope.isInRoots(element) &&
      element.closest(NON_RENDERED) === null &&
      scope.isVisible(element) &&
      scope.clipRect(element, rect, false) !== null
      ? rect
      : null;
  };

  const readOwnerStyle = (owner: Element, ctm: DOMMatrix | null) => {
    const style = getComputedStyle(owner);
    const fillOpacity = Number(style.fillOpacity);
    const strokeOpacity = Number(style.strokeOpacity);
    const normFill = Number.isFinite(fillOpacity) ? fillOpacity : 1;
    const normStroke = Number.isFinite(strokeOpacity) ? strokeOpacity : 1;
    let foregroundOpacity = normFill;

    for (const ancestor of scope.boxAncestorsOf(owner)) {
      const op = Number(getComputedStyle(ancestor).opacity);

      if (Number.isFinite(op)) {
        foregroundOpacity *= op;
      }
    }

    const baseSize = Number(style.fontSize.replace("px", ""));

    const rawScale =
      ctm === null
        ? 1
        : Math.min(Math.hypot(ctm.a, ctm.b), Math.hypot(ctm.c, ctm.d));

    const scale = Number.isFinite(rawScale) && rawScale > 0 ? rawScale : 1;
    const weight = Number(style.fontWeight);

    return {
      fill: style.fill.trim(),
      fillOpacity: normFill,
      fontSizePx: (baseSize > 0 ? baseSize : 12) * scale,
      fontWeight: Number.isFinite(weight) ? weight : 400,
      foregroundOpacity,
      stroke: style.stroke.trim(),
      strokeOpacity: normStroke,
      strokeWidth: Number(style.strokeWidth.replace("px", "")),
    };
  };

  const inspectText = (index: number, element: Element) => {
    const rect = visibleSvgRect(element);

    if (rect === null) {
      return;
    }

    const { owners, text } = scope.visibleTextOf(element, NON_RENDERED);

    const ctm =
      element instanceof SVGGraphicsElement ? element.getScreenCTM() : null;

    const runs = owners.map((owner) => readOwnerStyle(owner, ctm));
    const [primary] = runs;

    if (text.length === 0 || primary === undefined) {
      return;
    }

    const hasMixedTspan = runs.some(
      (run) =>
        run.fill !== primary.fill ||
        Math.abs(run.foregroundOpacity - primary.foregroundOpacity) > 1e-6 ||
        run.stroke !== primary.stroke ||
        run.strokeOpacity !== primary.strokeOpacity ||
        run.strokeWidth !== primary.strokeWidth ||
        Math.abs(run.fontSizePx - primary.fontSizePx) > 0.1 ||
        run.fontWeight !== primary.fontWeight
    );

    const ownerSvg = element.closest("svg");

    samples.push({
      ...primary,
      angleDeg:
        ctm === null
          ? 0
          : Math.abs((Math.atan2(ctm.b, ctm.a) * 180) / Math.PI) % 180,
      cantTellReason: hasMixedTspan ? "mixed-tspan" : null,
      id: scope.selectorOf(element),
      maxY: rect.bottom + window.scrollY,
      minY: rect.top + window.scrollY,
      svgKey: `svg:${ownerSvg === null ? -1 : scope.svgs.indexOf(ownerSvg)}`,
      text,
      textIndex: index,
    });
  };

  for (const [index, element] of scope.svgTexts.entries()) {
    inspectText(index, element);
  }

  for (const useEl of scope.queryAll("svg use")) {
    const rect = useEl instanceof SVGUseElement ? visibleSvgRect(useEl) : null;
    const href = useEl instanceof SVGUseElement ? useEl.href.baseVal : "";

    const target =
      rect !== null && href.startsWith("#")
        ? scope.findById(useEl, href.slice(1))
        : null;

    const textEl =
      target?.tagName.toLowerCase() === "text"
        ? target
        : (target?.querySelector("text") ?? null);

    const text = (textEl?.textContent ?? "").trim();

    if (rect !== null && text.length > 0) {
      samples.push({
        angleDeg: 0,
        cantTellReason: "use-instance",
        fill: "",
        fillOpacity: 1,
        fontSizePx: 16,
        fontWeight: 400,
        foregroundOpacity: 1,
        id: scope.selectorOf(useEl),
        maxY: rect.bottom + window.scrollY,
        minY: rect.top + window.scrollY,
        stroke: "none",
        strokeOpacity: 1,
        strokeWidth: 0,
        svgKey: "svg:-1",
        text,
        textIndex: -1,
      });
    }
  }

  return samples;
};

/** Browser-executed evaluator that walks each SVG text sample up to the document root for background layers. */
export const collectHtmlAncestorLayers = ({ indices, scope }: TextLookup) =>
  indices.map((textIndex) => {
    const element = textIndex < 0 ? null : (scope.svgTexts[textIndex] ?? null);

    if (element === null) {
      return null;
    }

    const htmlLayers: string[] = [];

    for (const ancestor of scope.boxAncestorsOf(element)) {
      const { backgroundColor: bg, backgroundImage } =
        getComputedStyle(ancestor);

      if (backgroundImage !== "none") {
        return null;
      }

      if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") {
        htmlLayers.unshift(bg);
      }
    }

    return htmlLayers;
  });

/** Browser-executed extractor for visible table cells contained by the audit roots. */
export const collectTableCells = (scope: AuditScope) => {
  const cells: TableCellSample[] = [];

  const ownerAlignment = (owner: Element, cell: Element) => {
    let blockOwner: Element | null = null;

    for (const cur of scope.boxAncestorsOf(owner)) {
      const style = getComputedStyle(cur);

      if (
        style.display.includes("flex") ||
        style.display.includes("grid") ||
        style.position === "absolute" ||
        style.position === "fixed" ||
        style.cssFloat !== "none"
      ) {
        return { reportedAlign: style.display, status: "uncertain" as const };
      }

      if (blockOwner === null && style.display !== "inline") {
        blockOwner = cur;
      }

      if (cur === cell) {
        break;
      }
    }

    const { direction, textAlign } = getComputedStyle(blockOwner ?? cell);

    const isRight =
      textAlign === "right" ||
      textAlign === "-webkit-right" ||
      (textAlign === "end" && direction === "ltr") ||
      (textAlign === "start" && direction === "rtl");

    return {
      reportedAlign: textAlign,
      status: isRight ? ("right" as const) : ("not-right" as const),
    };
  };

  for (const element of scope.queryAll("table td")) {
    if (
      !scope.isInRoots(element) ||
      element.querySelector("table") !== null ||
      !scope.isVisible(element)
    ) {
      continue;
    }

    const { owners, text } = scope.visibleTextOf(element);

    const visibleOwners = owners.filter((owner) => {
      const { color } = getComputedStyle(owner);

      return color !== "rgba(0, 0, 0, 0)" && color !== "transparent";
    });

    const alignments = visibleOwners.map((owner) =>
      ownerAlignment(owner, element)
    );

    const [first] = alignments;

    if (text.length > 0 && first !== undefined) {
      cells.push({
        alignmentStatus: alignments.every((a) => a.status === first.status)
          ? first.status
          : "uncertain",
        hasTabularNums: visibleOwners.every((owner) =>
          getComputedStyle(owner).fontVariantNumeric.includes("tabular-nums")
        ),
        reportedAlign: first.reportedAlign,
        selector: scope.selectorOf(element),
        text,
      });
    }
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
