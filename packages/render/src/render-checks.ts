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

const makeDiagnostic = (
  ruleId: string,
  selector: string,
  uri: string,
  outcome: Diagnostic["outcome"],
  message: string,
  fallback: {
    readonly fix: string;
    readonly severity: Diagnostic["severity"];
    readonly why: string;
  },
  fixOverride?: string
) => {
  const meta = getRuleMetadata(ruleId);

  return {
    citation: formatRuleCitations(ruleId),
    fix: fixOverride ?? meta?.remediation ?? fallback.fix,
    location: { selector, uri },
    message,
    outcome,
    ruleId,
    severity:
      outcome === "cantTell"
        ? "note"
        : (meta?.defaultSeverity ?? fallback.severity),
    why: meta?.expectation ?? fallback.why,
  } satisfies Diagnostic;
};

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

const shouldSkipOverlap = (
  overlap: { readonly a: LabelBox; readonly b: LabelBox },
  fullA: RotatedLabelBox | undefined,
  fullB: RotatedLabelBox | undefined
) =>
  (fullA?.groupId !== null &&
    fullA?.groupId !== undefined &&
    fullA.groupId === fullB?.groupId) ||
  isCoincidentHaloBox(overlap.a, overlap.b) ||
  ((fullA?.corners !== null || fullB?.corners !== null) &&
    fullA !== undefined &&
    fullB !== undefined &&
    !polygonsOverlap(toPolygon(fullA), toPolygon(fullB)));

/** Detects colliding rendered label boxes while excluding coincident text halos, same-label `<tspan>` runs, and non-intersecting rotated labels. */
export const checkOverlaps = (
  boxes: readonly RotatedLabelBox[],
  uri: string
) => {
  const boxById = new Map(boxes.map((box) => [box.id, box]));
  const diagnostics: Diagnostic[] = [];

  for (const overlap of findLabelOverlaps(boxes)) {
    const fullA = boxById.get(overlap.a.id);
    const fullB = boxById.get(overlap.b.id);

    if (shouldSkipOverlap(overlap, fullA, fullB)) {
      continue;
    }

    const isRotated =
      (fullA?.corners ?? null) !== null || (fullB?.corners ?? null) !== null;

    diagnostics.push(
      makeDiagnostic(
        "layout/label-overlap",
        `${fullA?.selector ?? overlap.a.id} & ${fullB?.selector ?? overlap.b.id}`,
        uri,
        "failed",
        isRotated
          ? `Labels "${overlap.a.text}" and "${overlap.b.text}" overlap.`
          : `Labels "${overlap.a.text}" and "${overlap.b.text}" overlap (${Math.round(overlap.overlapArea)}px²).`,
        {
          fix: "Reduce tick density, widen the figure, or abbreviate labels so text does not collide.",
          severity: "error",
          why: "Overlapping text makes axis values and annotations illegible.",
        }
      )
    );
  }

  return diagnostics;
};

const isVerticalAxisAngle = (angleDeg: number) =>
  angleDeg >= 85 && angleDeg <= 95;

const formatFailingContrast = (ratio: number, threshold: number) => {
  const two = ratio.toFixed(2);

  if (Number(two) < threshold) {
    return two;
  }

  const three = ratio.toFixed(3);

  return Number(three) < threshold
    ? three
    : (Math.floor(ratio * 100) / 100).toFixed(2);
};

const CONTRAST_FALLBACK = {
  fix: "Adjust the SVG text fill or underlying surface color to reach WCAG 2.2 minimum contrast.",
  severity: "error" as const,
  why: "Low-contrast chart labels are unreadable for low-vision readers.",
};

const checkContrastAbstention = (sample: SvgTextSample, uri: string) => {
  const ruleId = "perception/svg-text-contrast";

  if (sample.cantTellReason === "use-instance") {
    return makeDiagnostic(
      ruleId,
      sample.id,
      uri,
      "cantTell",
      `SVG <use> element references <text> ("${sample.text}") whose shadow-tree paint cannot be verified from DOM styles.`,
      CONTRAST_FALLBACK,
      "Inspect the rendered <use> text contrast visually or inline the <text> element directly."
    );
  }

  if (sample.cantTellReason === "mixed-tspan") {
    return makeDiagnostic(
      ruleId,
      sample.id,
      uri,
      "cantTell",
      `SVG text "${sample.text}" contains <tspan> runs with differing paint or typography.`,
      CONTRAST_FALLBACK,
      "Inspect each styled <tspan> contrast visually against the rendered background."
    );
  }

  if (sample.hasStroke) {
    return makeDiagnostic(
      ruleId,
      sample.id,
      uri,
      "cantTell",
      `SVG text "${sample.text}" uses a text stroke/halo whose effective contrast cannot be measured from fill alone.`,
      CONTRAST_FALLBACK,
      "Verify stroked or haloed SVG text contrast manually against the rendered paint."
    );
  }

  return null;
};

const checkSvgContrastSample = (sample: SvgTextSample, uri: string) => {
  const ruleId = "perception/svg-text-contrast";
  const abstention = checkContrastAbstention(sample, uri);

  if (abstention !== null) {
    return abstention;
  }

  const background =
    sample.backgroundLayers === null
      ? null
      : compositeBackgroundColors(sample.backgroundLayers);

  if (background === null) {
    return makeDiagnostic(
      ruleId,
      sample.id,
      uri,
      "cantTell",
      `SVG text "${sample.text}" sits over an unresolved background paint.`,
      CONTRAST_FALLBACK,
      "Verify SVG text contrast manually over layered SVGs, gradients, translucent layers, or embedded images."
    );
  }

  const metrics = measureContrast(
    sample.fill,
    background,
    sample.foregroundOpacity
  );

  if (metrics === null) {
    return makeDiagnostic(
      ruleId,
      sample.id,
      uri,
      "cantTell",
      `SVG text "${sample.text}" uses non-solid fill "${sample.fill}".`,
      CONTRAST_FALLBACK,
      "Use a standard CSS color for SVG text fill so contrast can be verified."
    );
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

  const isTranslucent =
    sample.foregroundOpacity < 1 || (getColorAlpha(sample.fill) ?? 1) < 1;

  const fix = isTranslucent
    ? `Increase the text or ancestor opacity and/or adjust the SVG text fill (${sample.fill}) against background (${background}) to reach at least ${threshold}:1 WCAG contrast.`
    : `Darken or lighten the SVG text fill (${sample.fill}) against background (${background}) to reach at least ${threshold}:1 WCAG contrast.`;

  return makeDiagnostic(
    ruleId,
    sample.id,
    uri,
    "failed",
    `SVG text "${sample.text}" has ${formatFailingContrast(metrics.wcag21, threshold)}:1 contrast (minimum ${threshold}:1, APCA Lc ${metrics.apcaLc.toFixed(1)}).`,
    CONTRAST_FALLBACK,
    fix
  );
};

const hasHorizontalVerticalPeer = (
  sample: SvgTextSample,
  samples: readonly SvgTextSample[]
) => {
  const sampleMidY = (sample.minY + sample.maxY) / 2;

  return samples.some((other) => {
    if (
      other === sample ||
      other.cantTellReason === "use-instance" ||
      other.svgKey !== sample.svgKey ||
      !isVerticalAxisAngle(other.angleDeg)
    ) {
      return false;
    }

    const otherMidY = (other.minY + other.maxY) / 2;

    return (
      Math.abs(other.minY - sample.minY) <= TICK_EDGE_TOLERANCE_PX ||
      Math.abs(other.maxY - sample.maxY) <= TICK_EDGE_TOLERANCE_PX ||
      Math.abs(otherMidY - sampleMidY) <= TICK_EDGE_TOLERANCE_PX
    );
  });
};

const ROTATION_FALLBACK = {
  fix: "Switch to horizontal bars, wrap labels, or abbreviate text instead of rotating steeply.",
  severity: "warning" as const,
  why: "Steeply rotated labels slow scanning and strain legibility.",
};

/** Evaluates SVG text contrast and steep label rotation across extracted SVG text samples. */
export const checkSvgText = (
  samples: readonly SvgTextSample[],
  uri: string
) => {
  const diagnostics: Diagnostic[] = [];

  for (const sample of samples) {
    const contrast = checkSvgContrastSample(sample, uri);

    if (contrast !== null) {
      diagnostics.push(contrast);
    }

    if (
      sample.cantTellReason === "use-instance" ||
      sample.angleDeg <= MAX_LABEL_ROTATION_DEG ||
      sample.angleDeg >= 180 - MAX_LABEL_ROTATION_DEG
    ) {
      continue;
    }

    if (isVerticalAxisAngle(sample.angleDeg)) {
      if (hasHorizontalVerticalPeer(sample, samples)) {
        diagnostics.push(
          makeDiagnostic(
            "layout/no-steep-rotated-labels",
            sample.id,
            uri,
            "cantTell",
            `SVG label "${sample.text}" is rotated ${Math.round(sample.angleDeg)} degrees in a horizontal row of vertical labels; verify it is not a rotated category tick.`,
            ROTATION_FALLBACK
          )
        );
      }

      continue;
    }

    diagnostics.push(
      makeDiagnostic(
        "layout/no-steep-rotated-labels",
        sample.id,
        uri,
        "failed",
        `SVG label "${sample.text}" is rotated ${Math.round(sample.angleDeg)} degrees (threshold ${MAX_LABEL_ROTATION_DEG} degrees).`,
        ROTATION_FALLBACK
      )
    );
  }

  return diagnostics;
};

/** Checks numeric HTML table cells for right-alignment and tabular numerals. */
export const checkNumericTableCells = (
  cells: readonly TableCellSample[],
  uri: string
) => {
  const diagnostics: Diagnostic[] = [];

  for (const cell of cells) {
    if (!NUMERIC_CELL.test(cell.text.trim())) {
      continue;
    }

    if (cell.alignmentStatus === "not-right") {
      diagnostics.push(
        makeDiagnostic(
          "table/numeric-right-align",
          cell.selector,
          uri,
          "failed",
          `Numeric table cell "${cell.text}" is aligned "${cell.reportedAlign}" instead of right.`,
          {
            fix: "Apply `text-align: right` to numeric table columns.",
            severity: "warning",
            why: "Right-aligned numbers let readers compare magnitudes down a column.",
          }
        )
      );
    } else if (cell.alignmentStatus === "uncertain") {
      diagnostics.push(
        makeDiagnostic(
          "table/numeric-right-align",
          cell.selector,
          uri,
          "cantTell",
          `Numeric table cell "${cell.text}" uses layout styling ("${cell.reportedAlign}") whose right alignment cannot be confirmed from text-align alone.`,
          {
            fix: "Inspect this numeric cell visually to confirm digits align on the right edge.",
            severity: "note",
            why: "Right-aligned numbers let readers compare magnitudes down a column.",
          },
          "Inspect this numeric cell visually to confirm digits align on the right edge."
        )
      );
    }

    if (!cell.hasTabularNums) {
      diagnostics.push(
        makeDiagnostic(
          "table/tabular-nums",
          cell.selector,
          uri,
          "failed",
          `Numeric table cell "${cell.text}" does not enable tabular numerals.`,
          {
            fix: "Set `font-variant-numeric: tabular-nums` on numeric table columns.",
            severity: "warning",
            why: "Proportional digits misalign decimal columns vertically.",
          }
        )
      );
    }
  }

  return diagnostics;
};

/** Checks whether an audit root (the document or a scoped container) overflows horizontally. */
export const checkOverflow = (overflow: OverflowMetrics, uri: string) =>
  overflow.scrollWidth <= overflow.clientWidth
    ? []
    : [
        makeDiagnostic(
          "dashboard/no-horizontal-overflow",
          overflow.selector,
          uri,
          "failed",
          `Rendered figure overflows horizontally (${overflow.scrollWidth}px content in ${overflow.clientWidth}px ${overflow.selector === "html" ? "viewport" : "container"}).`,
          {
            fix: "Make figure containers responsive so the layout fits the viewport width.",
            severity: "warning",
            why: "Horizontal scrolling breaks single-screen glanceability.",
          }
        ),
      ];

/** Emits a `cantTell` notice when offline route interception aborted external resource requests. */
export const checkBlockedResources = (
  blockedUrls: readonly string[],
  uri: string
) =>
  blockedUrls.length === 0
    ? []
    : [
        makeDiagnostic(
          "render/offline-resource-blocked",
          "document",
          uri,
          "cantTell",
          `Blocked ${blockedUrls.length} external resource request(s) offline; rendered audit may be incomplete.`,
          {
            fix: "Inline or bundle external scripts, stylesheets, and assets before running offline inspection.",
            severity: "note",
            why: "Offline isolation blocks external network dependencies that may affect rendering.",
          }
        ),
      ];
