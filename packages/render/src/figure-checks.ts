import { formatRuleCitations, getRuleMetadata } from "@xvx/core";
import type { Diagnostic } from "@xvx/core";

export interface FigureCandidate {
  readonly kind: "canvas" | "outlined-svg" | "svg-image";
  readonly selector: string;
  readonly svgKeys: readonly string[];
}

const FIGURE_REASONS = {
  canvas: "is drawn on <canvas>, which exposes no text or label geometry",
  "outlined-svg": "draws path outlines but has no visible <text> elements",
  "svg-image":
    "is an SVG embedded as an <img> data URI, whose text is not in the document",
} satisfies Record<FigureCandidate["kind"], string>;

/** Browser-executed extractor for visible, non-decorative figures inside the audit roots whose labels may not be inspectable. */
export const collectFigureCandidates = (roots: readonly Element[]) => {
  const NON_RENDERED_CONTAINERS =
    "defs, clipPath, mask, marker, pattern, symbol";

  const DECORATIVE_CONTAINERS = '[aria-hidden="true" i], button, a';
  const DECORATIVE_ROLES = new Set(["none", "presentation"]);
  const GLYPH_SELECTOR = "path, use";
  const VISIBILITY = { opacityProperty: true, visibilityProperty: true };
  const SVG_DATA_URI = /^data:image\/svg\+xml/iu;
  const ICON_MAX_PX = 32;
  const ICON_GRID_MAX_UNITS = 32;
  const SCALED_ICON_MAX_PX = 96;
  const getSelector = window.axe?.utils?.getSelector;
  const allSvgs = [...document.querySelectorAll("svg")];
  const candidates: FigureCandidate[] = [];

  const isVisible = (element: Element) => element.checkVisibility(VISIBILITY);

  const isDecorative = (element: Element) => {
    const [role] = (element.getAttribute("role") ?? "")
      .trim()
      .toLowerCase()
      .split(/\s+/u);

    return (
      DECORATIVE_ROLES.has(role ?? "") ||
      element.getAttribute("alt") === "" ||
      element.closest(DECORATIVE_CONTAINERS) !== null
    );
  };

  const isIcon = (svg: SVGSVGElement, { height, width }: DOMRect) => {
    const grid = svg.viewBox.baseVal;
    const size = Math.max(width, height);

    return (
      size <= ICON_MAX_PX ||
      (size <= SCALED_ICON_MAX_PX &&
        svg.hasAttribute("viewBox") &&
        Math.max(grid.width, grid.height) <= ICON_GRID_MAX_UNITS)
    );
  };

  const referencesPath = (use: SVGUseElement, seen: Set<Element>): boolean => {
    const href = use.href.baseVal;

    const target = href.startsWith("#")
      ? document.querySelector(`#${CSS.escape(href.slice(1))}`)
      : null;

    if (target === null || seen.has(target)) {
      return false;
    }

    seen.add(target);

    return [target, ...target.querySelectorAll(GLYPH_SELECTOR)].some(
      (element) =>
        element instanceof SVGPathElement ||
        (element instanceof SVGUseElement && referencesPath(element, seen))
    );
  };

  const drawsPath = (svg: SVGSVGElement) =>
    [...svg.querySelectorAll(GLYPH_SELECTOR)].some((element) => {
      if (
        element.closest(NON_RENDERED_CONTAINERS) !== null ||
        !isVisible(element)
      ) {
        return false;
      }

      const box = element.getBoundingClientRect();

      return (
        (box.width > 0 || box.height > 0) &&
        (!(element instanceof SVGUseElement) ||
          referencesPath(element, new Set()))
      );
    });

  const classify = (element: Element, box: DOMRect) => {
    if (element instanceof HTMLCanvasElement) {
      return "canvas" as const;
    }

    if (element instanceof HTMLImageElement) {
      return SVG_DATA_URI.test(element.currentSrc || element.src)
        ? ("svg-image" as const)
        : null;
    }

    return element instanceof SVGSVGElement &&
      element.parentElement?.closest("svg") === null &&
      !isIcon(element, box) &&
      drawsPath(element)
      ? ("outlined-svg" as const)
      : null;
  };

  for (const element of document.querySelectorAll("canvas, img, svg")) {
    const box = element.getBoundingClientRect();

    if (
      box.width === 0 ||
      box.height === 0 ||
      !roots.some((root) => root.contains(element)) ||
      isDecorative(element) ||
      !isVisible(element)
    ) {
      continue;
    }

    const kind = classify(element, box);

    if (kind !== null) {
      candidates.push({
        kind,
        selector: getSelector?.(element) ?? element.tagName.toLowerCase(),
        svgKeys:
          kind === "outlined-svg"
            ? allSvgs.flatMap((svg, index) =>
                element.contains(svg) ? [`svg:${index}`] : []
              )
            : [],
      });
    }
  }

  return candidates;
};

/** Emits a `cantTell` notice for each figure whose text layout XVX cannot verify from the DOM. */
export const checkUninspectableFigures = (
  figures: readonly FigureCandidate[],
  uri: string
) => {
  const ruleId = "render/uninspectable-figure";
  const meta = getRuleMetadata(ruleId);

  return figures.map(
    ({ kind, selector }) =>
      ({
        citation: formatRuleCitations(ruleId),
        fix:
          meta?.remediation ??
          "Export the figure as inline SVG with labels preserved as `<text>` elements.",
        location: { selector, uri },
        message: `Figure ${FIGURE_REASONS[kind]}; its text layout could not be verified.`,
        outcome: "cantTell",
        ruleId,
        severity: "note",
        why:
          meta?.expectation ??
          "Label checks need text and bounds exposed in the DOM.",
      }) satisfies Diagnostic
  );
};
