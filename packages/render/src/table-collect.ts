import type { AuditScope } from "./dom-scope.ts";

export interface TableCellSample {
  readonly fontVariantNumeric: string;
  readonly isRightAligned: boolean;
  readonly selector: string;
  readonly text: string;
}

interface HtmlLabelBox {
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

/** Measure rendered text ranges, including positions determined by grid, flex, floats and RTL layout. */
export const collectTableText = (scope: AuditScope) => {
  const VISIBILITY = { opacityProperty: true, visibilityProperty: true };
  const boxes: HtmlLabelBox[] = [];
  const cells: TableCellSample[] = [];
  const DIGIT = /\d/u;

  const textRuns = (root: Element) => {
    const runs: { host: Element; value: string; rects: DOMRect[] }[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();

    while (node !== null) {
      const host = node.parentElement;
      const value = node.textContent ?? "";

      if (
        host !== null &&
        value.trim().length > 0 &&
        host.checkVisibility(VISIBILITY)
      ) {
        const range = document.createRange();
        range.setStart(node, value.length - value.trimStart().length);
        range.setEnd(node, value.trimEnd().length);

        const rects = [...range.getClientRects()].filter(
          (rect) => rect.width > 0 && rect.height > 0
        );

        if (rects.length > 0) {
          runs.push({ host, value, rects });
        }
      }

      node = walker.nextNode();
    }

    return runs;
  };

  const isRightAligned = (
    cell: Element,
    host: Element,
    runs: ReturnType<typeof textRuns>
  ) => {
    const box = cell.getBoundingClientRect();
    let { left, right } = box;

    for (const ancestor of scope.boxAncestorsOf(host)) {
      const style = getComputedStyle(ancestor);
      left +=
        Number(style.paddingLeft.replace("px", "")) +
        Number(style.borderLeftWidth.replace("px", ""));
      right -=
        Number(style.paddingRight.replace("px", "")) +
        Number(style.borderRightWidth.replace("px", ""));

      if (ancestor === cell) {
        break;
      }
    }

    const rects = runs.flatMap((run) => run.rects);
    const flushRight = rects.some((rect) => Math.abs(rect.right - right) <= 1);

    if (!flushRight || rects.every((rect) => rect.left > left + 1)) {
      return flushRight;
    }

    const block =
      scope
        .boxAncestorsOf(host)
        .find((element) => getComputedStyle(element).display !== "inline") ??
      cell;

    const { textAlign, direction } = getComputedStyle(block);

    return (
      textAlign === "right" ||
      textAlign === "-webkit-right" ||
      textAlign === (direction === "rtl" ? "start" : "end")
    );
  };

  for (const [index, element] of scope
    .queryAll("th, caption, figcaption, table td")
    .entries()) {
    const cell = element.matches("td");

    if (
      !scope.isInRoots(element) ||
      (cell && element.querySelector("table") !== null) ||
      !element.checkVisibility(VISIBILITY)
    ) {
      continue;
    }

    const runs = textRuns(element);

    const text = runs
      .map((run) => run.value)
      .join("")
      .replaceAll(/\s+/gu, " ")
      .trim();

    if (text.length === 0) {
      continue;
    }

    const selector = scope.selectorOf(element);

    if (cell) {
      const number = runs.find((run) => DIGIT.test(run.value));

      if (number !== undefined) {
        cells.push({
          fontVariantNumeric: getComputedStyle(number.host).fontVariantNumeric,
          isRightAligned: isRightAligned(element, number.host, runs),
          selector,
          text,
        });
      }

      continue;
    }

    const elementKey = `html:${index}`;

    for (const run of runs) {
      for (const rect of run.rects) {
        const clipped = scope.clipToOverflow(run.host, rect);

        if (clipped !== null) {
          boxes.push({
            elementKey,
            id: `${elementKey}:${boxes.length}`,
            labelText: text,
            maxX: clipped.right,
            maxY: clipped.bottom,
            minX: clipped.left,
            minY: clipped.top,
            selector,
            text: run.value.trim(),
          });
        }
      }
    }
  }

  return { boxes, cells };
};
