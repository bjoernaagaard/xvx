import {
  compositeBackgroundColors,
  findLabelOverlaps,
  formatRuleCitations,
  getColorAlpha,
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
import { polygonIntersectionArea } from "./polygon-clip.ts";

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
const MAX_TICK_NEIGHBOR_GAP_PX = 100;
const MIN_OVERLAP_AREA_PX = 4;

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

/** Detects colliding rendered label boxes while excluding coincident text halos, intra-element runs, and non-intersecting rotated labels. */
export const checkOverlaps = (
  boxes: readonly RotatedLabelBox[],
  uri: string
) => {
  const boxById = new Map(boxes.map((box) => [box.id, box]));
  const ruleId = "layout/label-overlap";
  const meta = getRuleMetadata(ruleId);
  const diagnostics: Diagnostic[] = [];
  const reportedPairs = new Set<string>();

  for (const overlap of findLabelOverlaps(boxes, MIN_OVERLAP_AREA_PX)) {
    const fullA = boxById.get(overlap.a.id);
    const fullB = boxById.get(overlap.b.id);

    if (fullA === undefined || fullB === undefined) {
      continue;
    }

    if (
      fullA.elementKey === fullB.elementKey ||
      isCoincidentHaloBox(overlap.a, overlap.b)
    ) {
      continue;
    }

    const area =
      fullA.corners !== undefined || fullB.corners !== undefined
        ? polygonIntersectionArea(toPolygon(fullA), toPolygon(fullB))
        : overlap.overlapArea;

    if (area < MIN_OVERLAP_AREA_PX) {
      continue;
    }

    const pairKey = `${fullA.selector}\0${fullB.selector}`;

    if (reportedPairs.has(pairKey)) {
      continue;
    }

    reportedPairs.add(pairKey);

    diagnostics.push({
      citation: formatRuleCitations(ruleId),
      fix:
        meta?.remediation ??
        "Reduce tick density, widen the figure, or abbreviate labels so text does not collide.",
      location: { selector: `${fullA.selector} & ${fullB.selector}`, uri },
      message: `Labels "${fullA.labelText}" and "${fullB.labelText}" overlap (${Math.round(area)}px²).`,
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

const formatFailingContrast = (ratio: number, threshold: number) => {
  const two = ratio.toFixed(2);

  if (Number(two) < threshold) {
    return two;
  }

  const three = ratio.toFixed(3);

  if (Number(three) < threshold) {
    return three;
  }

  return (Math.floor(ratio * 1000) / 1000).toFixed(3);
};

const isVerticalAxisAngle = (angleDeg: number) =>
  angleDeg >= 85 && angleDeg <= 95;

const contrastNote = (
  selector: string,
  uri: string,
  message: string,
  fix: string,
  why: string
) =>
  ({
    citation: formatRuleCitations("perception/svg-text-contrast"),
    fix,
    location: { selector, uri },
    message,
    outcome: "cantTell",
    ruleId: "perception/svg-text-contrast",
    severity: "note",
    why,
  }) satisfies Diagnostic;

const buildContrastFailure = (
  sample: SvgTextSample,
  background: string,
  uri: string,
  wcag21: number,
  apcaLc: number
) => {
  const contrastId = "perception/svg-text-contrast";
  const contrastMeta = getRuleMetadata(contrastId);

  const isLargeText =
    sample.fontSizePx >= LARGE_TEXT_PX ||
    (sample.fontSizePx >= LARGE_BOLD_TEXT_PX &&
      sample.fontWeight >= BOLD_FONT_WEIGHT);

  const threshold = isLargeText
    ? WCAG_LARGE_TEXT_RATIO
    : WCAG_NORMAL_TEXT_RATIO;

  if (wcag21 >= threshold) {
    return null;
  }

  const effectiveAlpha =
    (getColorAlpha(sample.fill) ?? 1) * sample.foregroundOpacity;

  const fix =
    effectiveAlpha < 1
      ? `Increase the SVG text opacity (currently ${effectiveAlpha.toFixed(2)}) or adjust fill (${sample.fill}) against background (${background}) to reach at least ${threshold}:1 WCAG contrast.`
      : `Darken or lighten the SVG text fill (${sample.fill}) against background (${background}) to reach at least ${threshold}:1 WCAG contrast.`;

  return {
    citation: formatRuleCitations(contrastId),
    fix,
    location: { selector: sample.id, uri },
    message: `SVG text "${sample.text}" has ${formatFailingContrast(wcag21, threshold)}:1 contrast (minimum ${threshold}:1, APCA Lc ${apcaLc.toFixed(1)}).`,
    outcome: "failed",
    ruleId: contrastId,
    severity: contrastMeta?.defaultSeverity ?? "error",
    why:
      contrastMeta?.expectation ??
      "Low-contrast chart labels are unreadable for low-vision readers.",
  } satisfies Diagnostic;
};

const checkSvgContrastSample = (sample: SvgTextSample, uri: string) => {
  const contrastMeta = getRuleMetadata("perception/svg-text-contrast");

  if (sample.hasStroke) {
    return contrastNote(
      sample.id,
      uri,
      `SVG text "${sample.text}" uses a text stroke/halo whose effective contrast cannot be measured from fill alone.`,
      "Verify stroked or haloed SVG text contrast manually against the rendered paint.",
      contrastMeta?.expectation ??
        "Text halos alter effective edge contrast relative to the background."
    );
  }

  const background =
    sample.backgroundLayers === null
      ? null
      : compositeBackgroundColors(sample.backgroundLayers);

  if (background === null) {
    return contrastNote(
      sample.id,
      uri,
      `SVG text "${sample.text}" sits over an unresolved background paint.`,
      "Verify SVG text contrast manually over gradients, translucent layers, split surfaces, or embedded images.",
      contrastMeta?.expectation ??
        "Text contrast cannot be measured reliably against non-uniform or translucent surfaces."
    );
  }

  const metrics = measureContrast(
    sample.fill,
    background,
    sample.foregroundOpacity
  );

  if (metrics === null) {
    return contrastNote(
      sample.id,
      uri,
      `SVG text "${sample.text}" uses non-solid fill "${sample.fill}".`,
      "Use a standard CSS color for SVG text fill so contrast can be verified.",
      contrastMeta?.expectation ??
        "Text contrast requires resolvable foreground and background colors."
    );
  }

  return buildContrastFailure(
    sample,
    background,
    uri,
    metrics.wcag21,
    metrics.apcaLc
  );
};

const isPartOfVerticalTickCluster = (
  sample: SvgTextSample,
  samples: readonly SvgTextSample[]
) => {
  const peers = samples.filter(
    (other) =>
      other !== sample &&
      other.svgKey === sample.svgKey &&
      isVerticalAxisAngle(other.angleDeg) &&
      Math.sign(other.signedAngleDeg) === Math.sign(sample.signedAngleDeg) &&
      (Math.abs(other.minY - sample.minY) <= TICK_EDGE_TOLERANCE_PX ||
        Math.abs(other.maxY - sample.maxY) <= TICK_EDGE_TOLERANCE_PX ||
        Math.abs(other.centerY - sample.centerY) <= TICK_EDGE_TOLERANCE_PX)
  );

  if (peers.length === 0) {
    return false;
  }

  if (
    sample.inTickGroup ||
    (sample.signedAngleDeg >= 85 && sample.signedAngleDeg <= 95)
  ) {
    return true;
  }

  return peers.some(
    (other) =>
      Math.abs(other.centerX - sample.centerX) <= MAX_TICK_NEIGHBOR_GAP_PX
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
  const rotatedReported = new Set<string>();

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
      !rotatedReported.has(sample.id) &&
      sample.angleDeg > MAX_LABEL_ROTATION_DEG &&
      sample.angleDeg < 180 - MAX_LABEL_ROTATION_DEG
    ) {
      rotatedReported.add(sample.id);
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

    if (!cell.isRightAligned) {
      diagnostics.push({
        citation: formatRuleCitations(alignId),
        fix:
          alignMeta?.remediation ??
          "Apply `text-align: right` to numeric table columns.",
        location: { selector: cell.selector, uri },
        message: `Numeric table cell "${cell.text}" is not right-aligned.`,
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
