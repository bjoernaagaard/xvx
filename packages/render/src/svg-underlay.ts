import type { SamplePaint, SurfaceLookup } from "./dom-scope.ts";

/** Sample the browser's front-to-back hit stack at points in the text run's own coordinate system. */
export const collectSvgSurfaceStates = ({ scope, targets }: SurfaceLookup) => {
  const styles = new Map<Element, CSSStyleDeclaration>();

  const styleOf = (element: Element) => {
    const cached = styles.get(element);

    if (cached !== undefined) {
      return cached;
    }

    const style = getComputedStyle(element);
    styles.set(element, style);

    return style;
  };

  const opacities = new Map<Element, number>();

  const opacityOf = (element: Element) => {
    const cached = opacities.get(element);

    if (cached !== undefined) {
      return cached;
    }

    let opacity = 1;

    for (const ancestor of scope.boxAncestorsOf(element)) {
      const style = styleOf(ancestor);

      if (
        style.maskImage !== "none" ||
        style.filter !== "none" ||
        style.mixBlendMode !== "normal"
      ) {
        opacity = -1;
        break;
      }

      opacity *= Number(style.opacity);
    }

    opacities.set(element, opacity);

    return opacity;
  };

  const unknownPaint: SamplePaint = {
    color: null,
    opacity: 1,
    overlay: false,
    css: false,
  };

  const paintAt = (
    element: Element,
    point: DOMPoint,
    overlay: boolean,
    paints: SamplePaint[]
  ) => {
    const style = styleOf(element);
    const opacity = opacityOf(element);

    if (
      opacity === 0 ||
      style.visibility !== "visible" ||
      element instanceof SVGTextContentElement
    ) {
      return;
    }

    if (element instanceof SVGGeometryElement) {
      const inverse = element.getScreenCTM()?.inverse();

      if (inverse === undefined || !Number.isFinite(inverse.a)) {
        return;
      }

      const local = point.matrixTransform(inverse);
      const stroke = style.stroke !== "none" && element.isPointInStroke(local);
      const fill = style.fill !== "none" && element.isPointInFill(local);
      const layers = [];

      if (stroke) {
        layers.push({
          color: style.stroke,
          opacity: opacity * Number(style.strokeOpacity),
          overlay,
          css: false,
        });
      }

      if (fill) {
        layers.push({
          color: style.fill,
          opacity: opacity * Number(style.fillOpacity),
          overlay,
          css: false,
        });
      }

      paints.push(
        ...(style.paintOrder.startsWith("stroke")
          ? layers.toReversed()
          : layers)
      );

      return;
    }

    if (
      element.matches("image, use, img, canvas, video, iframe, object") ||
      style.backgroundImage !== "none"
    ) {
      paints.push({ ...unknownPaint, overlay });

      return;
    }

    if (
      (element instanceof HTMLElement || element instanceof SVGSVGElement) &&
      style.backgroundColor !== "rgba(0, 0, 0, 0)"
    ) {
      paints.push({
        color: style.backgroundColor,
        opacity,
        overlay,
        css: true,
      });
    }
  };

  // Gap: elementsFromPoint is viewport-only. Outside it, inspect simple isolated SVGs without scrolling the caller's page. https://www.w3.org/TR/cssom-view-1/#dom-document-elementsfrompoint
  const offscreenStack = (element: Element, point: DOMPoint) => {
    const ancestors = scope.boxAncestorsOf(element);

    const svg = ancestors.findLast(
      (node): node is SVGSVGElement => node instanceof SVGSVGElement
    );

    if (svg === undefined || !("getIntersectionList" in svg)) {
      return null;
    }

    const outer = ancestors.slice(ancestors.indexOf(svg));

    for (const layer of outer) {
      const style = styleOf(layer);

      if (
        style.transform !== "none" ||
        style.clipPath !== "none" ||
        style.rotate !== "none" ||
        style.scale !== "none"
      ) {
        return null;
      }

      const siblings = layer.parentElement?.children ?? [];

      for (const sibling of siblings) {
        if (sibling !== layer) {
          const box = sibling.getBoundingClientRect();

          if (
            point.x >= box.left &&
            point.x < box.right &&
            point.y >= box.top &&
            point.y < box.bottom
          ) {
            return null;
          }
        }
      }
    }

    const bounds = svg.getBoundingClientRect();
    const area = svg.createSVGRect();
    area.x = point.x - bounds.left - svg.clientLeft;
    area.y = point.y - bounds.top - svg.clientTop;
    area.width = 0.1;
    area.height = 0.1;

    if (
      scope.clipToOverflow(svg, {
        left: point.x,
        right: point.x + area.width,
        top: point.y,
        bottom: point.y + area.height,
      }) === null
    ) {
      return [];
    }

    return [...[...svg.getIntersectionList(area, null)].toReversed(), ...outer];
  };

  const inspectRun = ({
    elementIndex,
    rect,
    corners,
    compoundUse,
  }: SurfaceLookup["targets"][number]) => {
    const element = scope.svgTexts[elementIndex];
    const samples: SamplePaint[][] = [];

    if (element === undefined) {
      return samples;
    }

    const tree =
      scope
        .ancestorsOf(element)
        .map((node) => node.getRootNode())
        .find((node) => node instanceof ShadowRoot) ?? document;

    const [origin, right, , bottom] = corners ?? [];

    const pointAt = (u: number, v: number) => {
      if (origin && right && bottom) {
        return new DOMPoint(
          origin[0] + u * (right[0] - origin[0]) + v * (bottom[0] - origin[0]),
          origin[1] + u * (right[1] - origin[1]) + v * (bottom[1] - origin[1])
        );
      }

      return new DOMPoint(
        rect.left + u * (rect.right - rect.left),
        rect.top + v * (rect.bottom - rect.top)
      );
    };

    for (const u of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      for (const v of [0.2, 0.5, 0.8]) {
        const point = pointAt(u, v);

        const stack =
          point.x >= 0 &&
          point.x < innerWidth &&
          point.y >= 0 &&
          point.y < innerHeight
            ? tree.elementsFromPoint(point.x, point.y)
            : offscreenStack(element, point);

        if (stack === null) {
          samples.push([unknownPaint]);
          continue;
        }

        const at = stack.findIndex((hit) => element.contains(hit));

        if (at === -1) {
          continue;
        }

        const paints: SamplePaint[] = [];

        for (const [index, hit] of stack.entries()) {
          if (index === at) {
            if (compoundUse) {
              paints.push(unknownPaint);
            }
          } else if (!element.contains(hit)) {
            paintAt(hit, point, index < at, paints);
          }
        }

        samples.push(paints);
      }
    }

    return samples;
  };

  // Gap: hit testing skips pointer-events:none. A synchronous constructable sheet includes those layers without rewriting caller attributes or styles. https://www.w3.org/TR/css-ui-4/#pointer-events-control
  const sheet = new CSSStyleSheet();
  sheet.replaceSync("* { pointer-events: auto !important; }");

  try {
    for (const tree of scope.trees) {
      tree.adoptedStyleSheets.push(sheet);
    }

    return targets.map(inspectRun);
  } finally {
    for (const tree of scope.trees) {
      const index = tree.adoptedStyleSheets.indexOf(sheet);

      if (index !== -1) {
        tree.adoptedStyleSheets.splice(index, 1);
      }
    }
  }
};
