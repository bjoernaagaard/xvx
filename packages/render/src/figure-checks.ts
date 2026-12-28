import { formatRuleCitations, getRuleMetadata } from "@xvx/core";
import type { Diagnostic } from "@xvx/core";

import type { SvgPaint } from "./dom-collect.ts";
import type { AuditScope } from "./dom-scope.ts";

export interface FigureCandidate {
  readonly kind: "canvas" | "outlined-svg" | "svg-image";
  /** Distinct computed paints of the rendered paths in an outlined SVG; empty for other kinds. */
  readonly pathPaints: readonly SvgPaint[];
  readonly selector: string;
  readonly svgKeys: readonly string[];
}

interface UseInstance {
  readonly paint: readonly string[];
  readonly target: Element;
}

const FIGURE_REASONS = {
  canvas: "is drawn on <canvas>, which exposes no text or label geometry",
  "outlined-svg": "draws path outlines but has no visible <text> elements",
  "svg-image":
    "is an SVG embedded as an <img> data URI, whose text is not in the document",
} satisfies Record<FigureCandidate["kind"], string>;

/** Browser-executed extractor for visible, non-decorative figures inside the audit roots whose labels may not be inspectable. */
export const collectFigureCandidates = (scope: AuditScope) => {
  const NON_RENDERED_CONTAINERS =
    "defs, clipPath, mask, marker, pattern, symbol";

  const PAINT_PROPERTIES = [
    "fill",
    "fill-opacity",
    "stroke",
    "stroke-opacity",
    "stroke-width",
  ];

  const LENGTH_UNIT = /[a-z%]+$/u;
  const HIDDEN_CONTAINERS = '[aria-hidden="true" i]';
  const CONTROL_CONTAINERS = "button, a";
  const DECORATIVE_ROLES = new Set(["none", "presentation"]);
  const GLYPH_SELECTOR = "path, use";
  const VISIBILITY = { opacityProperty: true, visibilityProperty: true };
  const SVG_DATA_URI = /^data:image\/svg\+xml/iu;
  const ICON_MAX_PX = 32;
  const ICON_GRID_MAX_UNITS = 32;
  const SCALED_ICON_MAX_PX = 96;
  const candidates: FigureCandidate[] = [];

  const isVisible = (element: Element) => element.checkVisibility(VISIBILITY);

  const isDecorative = (element: Element, { height, width }: DOMRect) => {
    const [role] = (element.getAttribute("role") ?? "")
      .trim()
      .toLowerCase()
      .split(/\s+/u);

    return (
      DECORATIVE_ROLES.has(role ?? "") ||
      element.getAttribute("alt") === "" ||
      scope
        .ancestorsOf(element)
        .some(
          (ancestor) =>
            ancestor.matches(HIDDEN_CONTAINERS) ||
            (ancestor.matches(CONTROL_CONTAINERS) &&
              Math.max(width, height) <= SCALED_ICON_MAX_PX)
        )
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

  const isSetInTarget = (
    element: Element,
    target: Element,
    property: string
  ) => {
    const outer = target.parentElement;

    return (
      outer === null ||
      getComputedStyle(element).getPropertyValue(property) !==
        getComputedStyle(outer).getPropertyValue(property) ||
      scope
        .ancestorsOf(element)
        .some(
          (node) =>
            target.contains(node) &&
            (node.hasAttribute(property) ||
              (node instanceof SVGElement &&
                node.style.getPropertyValue(property) !== ""))
        )
    );
  };

  // Gap: browsers do not expose the instance tree of a <use>, so paint the target leaves unset is taken from the <use> that renders it. https://www.w3.org/TR/SVG2/struct.html#UseShadowTree
  const readPaint = (element: Element, instance: UseInstance | null) =>
    PAINT_PROPERTIES.map((property, index) => {
      const inherited = instance?.paint[index];

      return instance === null ||
        inherited === undefined ||
        isSetInTarget(element, instance.target, property)
        ? getComputedStyle(element).getPropertyValue(property)
        : inherited;
    });

  const collectPathPaints = (svg: SVGSVGElement) => {
    const paints = new Map<string, SvgPaint>();
    const visited = new Map<Element, Set<string>>();

    const visit = (element: Element, instance: UseInstance | null) => {
      const paint = readPaint(element, instance);
      const key = paint.join("|");

      if (!(element instanceof SVGUseElement)) {
        const [fill, fillOpacity, stroke, strokeOpacity, strokeWidth] = paint;

        paints.set(key, {
          fill: fill ?? "none",
          fillOpacity: Number(fillOpacity ?? "1"),
          stroke: stroke ?? "none",
          strokeOpacity: Number(strokeOpacity ?? "1"),
          strokeWidth: Number((strokeWidth ?? "1").replace(LENGTH_UNIT, "")),
        });

        return;
      }

      const href = element.href.baseVal;

      const target = href.startsWith("#")
        ? scope.findById(element, href.slice(1))
        : null;

      if (target === null || visited.get(target)?.has(key) === true) {
        return;
      }

      visited.set(target, (visited.get(target) ?? new Set()).add(key));

      for (const node of [target, ...target.querySelectorAll(GLYPH_SELECTOR)]) {
        const container = node.closest(NON_RENDERED_CONTAINERS);

        const isUnrendered =
          container !== null &&
          container !== target &&
          target.contains(container);

        if (node.matches(GLYPH_SELECTOR) && !isUnrendered) {
          visit(node, { paint, target });
        }
      }
    };

    for (const element of svg.querySelectorAll(GLYPH_SELECTOR)) {
      const box = element.getBoundingClientRect();

      if (
        (box.width > 0 || box.height > 0) &&
        element.closest(NON_RENDERED_CONTAINERS) === null &&
        isVisible(element)
      ) {
        visit(element, null);
      }
    }

    return [...paints.values()];
  };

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
      (element.parentElement?.closest("svg") ?? null) === null &&
      !isIcon(element, box)
      ? ("outlined-svg" as const)
      : null;
  };

  for (const element of scope.queryAll("canvas, img, svg")) {
    const box = element.getBoundingClientRect();

    if (
      box.width === 0 ||
      box.height === 0 ||
      !scope.isInRoots(element) ||
      isDecorative(element, box) ||
      !isVisible(element)
    ) {
      continue;
    }

    const kind = classify(element, box);

    if (kind !== null) {
      candidates.push({
        kind,
        pathPaints:
          element instanceof SVGSVGElement ? collectPathPaints(element) : [],
        selector: scope.selectorOf(element),
        svgKeys:
          kind === "outlined-svg"
            ? scope.svgs.flatMap((svg, index) =>
                scope.ancestorsOf(svg).includes(element) ? [`svg:${index}`] : []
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
