import type { AuditScope } from "./dom-scope.ts";

export interface TableCellSample {
  readonly fontVariantNumeric: string;
  readonly isRightAligned: boolean;
  readonly selector: string;
  readonly text: string;
  readonly textAlign: string;
}

export interface HtmlLabelBox {
  readonly elementKey: string;
  readonly id: string;
  readonly labelText: string;
  readonly maxX: number;
  readonly maxY: number;
  readonly minX: number;
  readonly minY: number;
  readonly selector: string;
  readonly text: string;
}

/** Browser-executed extractor for clipped visible text boxes of HTML headers and captions (`th, caption, figcaption`). */
export const collectHtmlLabelBoxes = (scope: AuditScope) => {
  const VISIBILITY = { opacityProperty: true, visibilityProperty: true };
  const boxes: HtmlLabelBox[] = [];

  const readVisibleText = (root: Element) => {
    const parts: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();

    while (node !== null) {
      const host = node.parentElement;

      if (host !== null && host.checkVisibility(VISIBILITY)) {
        parts.push(node.textContent ?? "");
      }

      node = walker.nextNode();
    }

    return parts.join("").replaceAll(/\s+/gu, " ").trim();
  };

  const clipRect = (element: Element, rect: DOMRect) => {
    let { bottom, left, right, top } = rect;

    for (const ancestor of scope.boxAncestorsOf(element)) {
      if (ancestor === document.documentElement || ancestor === document.body) {
        continue;
      }

      const style = getComputedStyle(ancestor);

      if (style.overflowX === "visible" && style.overflowY === "visible") {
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

  let elementCounter = 0;

  for (const element of scope.queryAll("th, caption, figcaption")) {
    if (!scope.isInRoots(element) || !element.checkVisibility(VISIBILITY)) {
      continue;
    }

    const labelText = readVisibleText(element);

    if (labelText.length === 0) {
      continue;
    }

    const selector = scope.selectorOf(element);
    elementCounter += 1;
    const elementKey = `html:${elementCounter}`;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    let runIndex = 0;

    while (node !== null) {
      const value = node.textContent ?? "";
      const host = node.parentElement;

      if (
        value.trim().length > 0 &&
        host !== null &&
        host.checkVisibility(VISIBILITY)
      ) {
        const range = document.createRange();
        const leading = value.length - value.trimStart().length;
        const trailing = value.trimEnd().length;
        range.setStart(node, leading);
        range.setEnd(node, trailing);

        for (const rect of range.getClientRects()) {
          if (rect.width <= 0 || rect.height <= 0) {
            continue;
          }

          const clipped = clipRect(host, rect);

          if (clipped === null) {
            continue;
          }

          runIndex += 1;
          boxes.push({
            elementKey,
            id: `${elementKey}:${runIndex}`,
            labelText,
            maxX: clipped.right,
            maxY: clipped.bottom,
            minX: clipped.left,
            minY: clipped.top,
            selector,
            text: value.trim(),
          });
        }
      }

      node = walker.nextNode();
    }
  }

  return boxes;
};

/** Browser-executed extractor for visible HTML table cells using visible text and effective text-bearing styles. */
export const collectTableCells = (scope: AuditScope) => {
  const VISIBILITY = { opacityProperty: true, visibilityProperty: true };
  const RIGHT_LITERAL = new Set(["-webkit-right", "right"]);
  const FLEX_END = new Set(["end", "flex-end", "right"]);
  const FLEX_START = new Set(["flex-start", "normal", "start"]);

  const FLEX_CONTAINERS = new Set([
    "flex",
    "grid",
    "inline-flex",
    "inline-grid",
  ]);

  const cells: TableCellSample[] = [];

  const readVisibleText = (root: Element) => {
    const parts: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();

    while (node !== null) {
      const host = node.parentElement;

      if (host !== null && host.checkVisibility(VISIBILITY)) {
        parts.push(node.textContent ?? "");
      }

      node = walker.nextNode();
    }

    return parts.join("").replaceAll(/\s+/gu, " ").trim();
  };

  const findVisibleTextHost = (cell: Element) => {
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();

    while (node !== null) {
      const host = node.parentElement;

      if (
        (node.textContent ?? "").trim().length > 0 &&
        host !== null &&
        host.checkVisibility(VISIBILITY)
      ) {
        return host;
      }

      node = walker.nextNode();
    }

    return cell;
  };

  const evaluateAlignment = (cell: Element, textHost: Element) => {
    let current: Element | null = textHost;
    let controllingBlock: Element = cell;
    let foundBlock = false;

    while (current !== null) {
      const style = getComputedStyle(current);

      if (FLEX_CONTAINERS.has(style.display)) {
        const justify = style.justifyContent.trim();
        const isRowReverse = style.flexDirection === "row-reverse";

        const childAutoLeft =
          current !== textHost &&
          getComputedStyle(textHost).marginLeft === "auto";

        const logicalRight =
          style.direction === "rtl" ? !isRowReverse : isRowReverse;

        const alignedRight =
          childAutoLeft ||
          (logicalRight
            ? FLEX_START.has(justify) || justify === "right"
            : FLEX_END.has(justify));

        return {
          isRightAligned: alignedRight,
          textAlign: justify,
        };
      }

      if (
        !foundBlock &&
        style.display !== "inline" &&
        style.display !== "contents"
      ) {
        controllingBlock = current;
        foundBlock = true;
      }

      if (current === cell) {
        break;
      }

      current = current.parentElement;
    }

    const style = getComputedStyle(controllingBlock);
    const align = style.textAlign;
    const isRtl = style.direction === "rtl";

    const isRightAligned =
      RIGHT_LITERAL.has(align) ||
      (!isRtl && align === "end") ||
      (isRtl && align === "start");

    return { isRightAligned, textAlign: align };
  };

  for (const element of scope.queryAll("table td")) {
    if (
      !scope.isInRoots(element) ||
      element.querySelector("table") !== null ||
      !element.checkVisibility(VISIBILITY)
    ) {
      continue;
    }

    const visibleText = readVisibleText(element);

    if (visibleText.length === 0) {
      continue;
    }

    const textHost = findVisibleTextHost(element);
    const hostStyle = getComputedStyle(textHost);
    const { isRightAligned, textAlign } = evaluateAlignment(element, textHost);

    cells.push({
      fontVariantNumeric: hostStyle.fontVariantNumeric,
      isRightAligned,
      selector: scope.selectorOf(element),
      text: visibleText,
      textAlign,
    });
  }

  return cells;
};
