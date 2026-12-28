import {
  compositeBackgroundColors,
  findLabelOverlaps,
  formatRuleCitations,
  getRuleMetadata,
  measureContrast,
} from "@xvx/core";
import type { Diagnostic, LabelBox } from "@xvx/core";

import type {
  OverflowMetrics,
  RotatedLabelBox,
  TableCellSample,
} from "./dom-collect.ts";
import type { SvgTextSample } from "./inspect-dom.ts";

const NUMERIC_CELL =
  /^(?:\([+\-−]?(?:[$€£¥])?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?\)|[+\-−]?(?:[$€£¥])?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?)$/u;

const WCAG_NORMAL_TEXT_RATIO = 4.5;
const WCAG_LARGE_TEXT_RATIO = 3;
const LARGE_TEXT_PX = 24;
const LARGE_BOLD_TEXT_PX = 18.66;
const BOLD_FONT_WEIGHT = 700;
const MAX_LABEL_ROTATION_DEG = 30;
const HALO_TOLERANCE_PX = 3;
const TICK_EDGE_TOLERANCE_PX = 10;
const MIN_VERTICAL_TICK_CLUSTER = 3;
const RIGHT_ALIGN_VALUES = new Set(["-webkit-right", "end", "right"]);

// Gap: rbush indexes axis-aligned bounding boxes only, so rotated parallel labels need a 4-corner SAT filter to avoid false positives. https://github.com/mourner/rbush#readme
const polygonsOverlap = (
  polyA: readonly (readonly [number, number])[],
  polyB: readonly (readonly [number, number])[]
) => {
  for (const poly of [polyA, polyB]) {
    for (let i = 0; i < poly.length; i += 1) {
      const p1 = poly[i];
      const p2 = poly[(i + 1) % poly.length];

      if (p1 === undefined || p2 === undefined) {
        continue;
      }

      const axisX = p2[1] - p1[1];
      const axisY = p1[0] - p2[0];
      const projA = polyA.map(([x, y]) => x * axisX + y * axisY);
      const projB = polyB.map(([x, y]) => x * axisX + y * axisY);

      if (
        Math.max(...projA) <= Math.min(...projB) ||
        Math.max(...projB) <= Math.min(...projA)
      ) {
        return false;
      }
    }
  }

  return true;
};

const toPolygon = (box: RotatedLabelBox) =>
  box.corners ??
  ([
    [box.minX, box.minY],
    [box.maxX, box.minY],
    [box.maxX, box.maxY],
    [box.minX, box.maxY],
  ] as const);

const isCoincidentHaloBox = (a: LabelBox, b: LabelBox) =>
  a.text === b.text &&
  Math.abs(a.minX - b.minX) <= HALO_TOLERANCE_PX &&
  Math.abs(a.minY - b.minY) <= HALO_TOLERANCE_PX &&
  Math.abs(a.maxX - b.maxX) <= HALO_TOLERANCE_PX &&
  Math.abs(a.maxY - b.maxY) <= HALO_TOLERANCE_PX;

/** Detects colliding rendered label boxes while excluding coincident text halos and non-intersecting rotated labels. */
export const checkOverlaps = (
  boxes: readonly RotatedLabelBox[],
  uri: string
) => {
  const boxById = new Map(boxes.map((box) => [box.id, box]));
  const ruleId = "layout/label-overlap";
  const meta = getRuleMetadata(ruleId);
  const diagnostics: Diagnostic[] = [];

  for (const overlap of findLabelOverlaps(boxes)) {
    if (isCoincidentHaloBox(overlap.a, overlap.b)) {
      continue;
    }

    const fullA = boxById.get(overlap.a.id);
    const fullB = boxById.get(overlap.b.id);

    if (
      fullA !== undefined &&
      fullB !== undefined &&
      (fullA.corners !== undefined || fullB.corners !== undefined) &&
      !polygonsOverlap(toPolygon(fullA), toPolygon(fullB))
    ) {
      continue;
    }

    diagnostics.push({
      citation: formatRuleCitations(ruleId),
      fix:
        meta?.remediation ??
        "Reduce tick density, widen the figure, or abbreviate labels so text does not collide.",
      location: { selector: `${overlap.a.id} & ${overlap.b.id}`, uri },
      message: `Labels "${overlap.a.text}" and "${overlap.b.text}" overlap (${Math.round(overlap.overlapArea)}px²).`,
      outcome: "failed",
      ruleId,
      severity: meta?.defaultSeverity ?? "error",
      why:
        meta?.expectation ??
        "Overlapping text makes axis values and annotations illegible.",
    });
  }

  return diagnostics;
};

const isVerticalAxisAngle = (angleDeg: number) =>
  angleDeg >= 85 && angleDeg <= 95;

const checkSvgContrastSample = (sample: SvgTextSample, uri: string) => {
  const contrastId = "perception/svg-text-contrast";
  const contrastMeta = getRuleMetadata(contrastId);

  if (sample.hasStroke) {
    return {
      citation: formatRuleCitations(contrastId),
      fix: "Verify stroked or haloed SVG text contrast manually against the rendered paint.",
      location: { selector: sample.id, uri },
      message: `SVG text "${sample.text}" uses a text stroke/halo whose effective contrast cannot be measured from fill alone.`,
      outcome: "cantTell",
      ruleId: contrastId,
      severity: "note",
      why:
        contrastMeta?.expectation ??
        "Text halos alter effective edge contrast relative to the background.",
    } satisfies Diagnostic;
  }

  const background =
    sample.backgroundLayers === null
      ? null
      : compositeBackgroundColors(sample.backgroundLayers);

  if (background === null) {
    return {
      citation: formatRuleCitations(contrastId),
      fix: "Verify SVG text contrast manually over gradients, translucent layers, or embedded images.",
      location: { selector: sample.id, uri },
      message: `SVG text "${sample.text}" sits over an unresolved background paint.`,
      outcome: "cantTell",
      ruleId: contrastId,
      severity: "note",
      why:
        contrastMeta?.expectation ??
        "Text contrast cannot be measured reliably against non-uniform or translucent surfaces.",
    } satisfies Diagnostic;
  }

  const metrics = measureContrast(
    sample.fill,
    background,
    sample.foregroundOpacity
  );

  if (metrics === null) {
    return {
      citation: formatRuleCitations(contrastId),
      fix: "Use a standard CSS color for SVG text fill so contrast can be verified.",
      location: { selector: sample.id, uri },
      message: `SVG text "${sample.text}" uses non-solid fill "${sample.fill}".`,
      outcome: "cantTell",
      ruleId: contrastId,
      severity: "note",
      why:
        contrastMeta?.expectation ??
        "Text contrast requires resolvable foreground and background colors.",
    } satisfies Diagnostic;
  }

  const isLargeText =
    sample.fontSizePx >= LARGE_TEXT_PX ||
    (sample.fontSizePx >= LARGE_BOLD_TEXT_PX &&
      sample.fontWeight >= BOLD_FONT_WEIGHT);

  const threshold = isLargeText
    ? WCAG_LARGE_TEXT_RATIO
    : WCAG_NORMAL_TEXT_RATIO;

  if (metrics.wcag21 >= threshold) {
    return null;
  }

  return {
    citation: formatRuleCitations(contrastId),
    fix: `Darken or lighten the SVG text fill (${sample.fill}) against background (${background}) to reach at least ${threshold}:1 WCAG contrast.`,
    location: { selector: sample.id, uri },
    message: `SVG text "${sample.text}" has ${metrics.wcag21.toFixed(2)}:1 contrast (minimum ${threshold}:1, APCA Lc ${metrics.apcaLc.toFixed(1)}).`,
    outcome: "failed",
    ruleId: contrastId,
    severity: contrastMeta?.defaultSeverity ?? "error",
    why:
      contrastMeta?.expectation ??
      "Low-contrast chart labels are unreadable for low-vision readers.",
  } satisfies Diagnostic;
};

const isPartOfVerticalTickCluster = (
  sample: SvgTextSample,
  samples: readonly SvgTextSample[]
) => {
  if (sample.textAnchor === "middle") {
    return false;
  }

  let alignedMinCount = 0;
  let alignedMaxCount = 0;

  for (const other of samples) {
    if (
      other.svgKey !== sample.svgKey ||
      other.textAnchor === "middle" ||
      !isVerticalAxisAngle(other.angleDeg)
    ) {
      continue;
    }

    if (Math.abs(other.minY - sample.minY) <= TICK_EDGE_TOLERANCE_PX) {
      alignedMinCount += 1;
    }

    if (Math.abs(other.maxY - sample.maxY) <= TICK_EDGE_TOLERANCE_PX) {
      alignedMaxCount += 1;
    }
  }

  return (
    alignedMinCount >= MIN_VERTICAL_TICK_CLUSTER ||
    alignedMaxCount >= MIN_VERTICAL_TICK_CLUSTER
  );
};

/** Evaluates SVG text contrast and steep label rotation across extracted SVG text samples. */
export const checkSvgText = (
  samples: readonly SvgTextSample[],
  uri: string
) => {
  const diagnostics: Diagnostic[] = [];
  const rotationId = "layout/no-steep-rotated-labels";
  const rotationMeta = getRuleMetadata(rotationId);

  for (const sample of samples) {
    const contrastDiagnostic = checkSvgContrastSample(sample, uri);

    if (contrastDiagnostic !== null) {
      diagnostics.push(contrastDiagnostic);
    }

    const isVerticalTitle =
      isVerticalAxisAngle(sample.angleDeg) &&
      !isPartOfVerticalTickCluster(sample, samples);

    if (
      !isVerticalTitle &&
      sample.angleDeg > MAX_LABEL_ROTATION_DEG &&
      sample.angleDeg < 180 - MAX_LABEL_ROTATION_DEG
    ) {
      diagnostics.push({
        citation: formatRuleCitations(rotationId),
        fix:
          rotationMeta?.remediation ??
          "Switch to horizontal bars, wrap labels, or abbreviate text instead of rotating steeply.",
        location: { selector: sample.id, uri },
        message: `SVG label "${sample.text}" is rotated ${Math.round(sample.angleDeg)} degrees (threshold ${MAX_LABEL_ROTATION_DEG} degrees).`,
        outcome: "failed",
        ruleId: rotationId,
        severity: rotationMeta?.defaultSeverity ?? "warning",
        why:
          rotationMeta?.expectation ??
          "Steeply rotated labels slow scanning and strain legibility.",
      });
    }
  }

  return diagnostics;
};

/** Checks numeric HTML table cells for right-alignment and tabular numerals. */
export const checkNumericTableCells = (
  cells: readonly TableCellSample[],
  uri: string
) => {
  const diagnostics: Diagnostic[] = [];
  const alignId = "table/numeric-right-align";
  const tabularId = "table/tabular-nums";
  const alignMeta = getRuleMetadata(alignId);
  const tabularMeta = getRuleMetadata(tabularId);

  for (const cell of cells) {
    if (!NUMERIC_CELL.test(cell.text.trim())) {
      continue;
    }

    if (!RIGHT_ALIGN_VALUES.has(cell.textAlign)) {
      diagnostics.push({
        citation: formatRuleCitations(alignId),
        fix:
          alignMeta?.remediation ??
          "Apply `text-align: right` to numeric table columns.",
        location: { selector: cell.selector, uri },
        message: `Numeric table cell "${cell.text}" is aligned "${cell.textAlign}" instead of right.`,
        outcome: "failed",
        ruleId: alignId,
        severity: alignMeta?.defaultSeverity ?? "warning",
        why:
          alignMeta?.expectation ??
          "Right-aligned numbers let readers compare magnitudes down a column.",
      });
    }

    if (!cell.fontVariantNumeric.includes("tabular-nums")) {
      diagnostics.push({
        citation: formatRuleCitations(tabularId),
        fix:
          tabularMeta?.remediation ??
          "Set `font-variant-numeric: tabular-nums` on numeric table columns.",
        location: { selector: cell.selector, uri },
        message: `Numeric table cell "${cell.text}" does not enable tabular numerals.`,
        outcome: "failed",
        ruleId: tabularId,
        severity: tabularMeta?.defaultSeverity ?? "warning",
        why:
          tabularMeta?.expectation ??
          "Proportional digits misalign decimal columns vertically.",
      });
    }
  }

  return diagnostics;
};

/** Checks whether an audit root (the document or a scoped container) overflows horizontally. */
export const checkOverflow = (overflow: OverflowMetrics, uri: string) => {
  if (overflow.scrollWidth <= overflow.clientWidth) {
    return [];
  }

  const ruleId = "dashboard/no-horizontal-overflow";
  const meta = getRuleMetadata(ruleId);

  return [
    {
      citation: formatRuleCitations(ruleId),
      fix:
        meta?.remediation ??
        "Make figure containers responsive so the layout fits the viewport width.",
      location: { selector: overflow.selector, uri },
      message: `Rendered figure overflows horizontally (${overflow.scrollWidth}px content in ${overflow.clientWidth}px ${overflow.selector === "html" ? "viewport" : "container"}).`,
      outcome: "failed",
      ruleId,
      severity: meta?.defaultSeverity ?? "warning",
      why:
        meta?.expectation ??
        "Horizontal scrolling breaks single-screen glanceability.",
    },
  ] satisfies Diagnostic[];
};

/** Emits a `cantTell` notice when offline route interception aborted external resource requests. */
export const checkBlockedResources = (
  blockedUrls: readonly string[],
  uri: string
) => {
  if (blockedUrls.length === 0) {
    return [];
  }

  const ruleId = "render/offline-resource-blocked";
  const meta = getRuleMetadata(ruleId);

  return [
    {
      citation: formatRuleCitations(ruleId),
      fix:
        meta?.remediation ??
        "Inline or bundle external scripts, stylesheets, and assets before running offline inspection.",
      location: { selector: "document", uri },
      message: `Blocked ${blockedUrls.length} external resource request(s) offline; rendered audit may be incomplete.`,
      outcome: "cantTell",
      ruleId,
      severity: "note",
      why:
        meta?.expectation ??
        "Offline isolation blocks external network dependencies that may affect rendering.",
    },
  ] satisfies Diagnostic[];
};
