import type axe from "axe-core";

/** Page-side view of the audited DOM that treats open shadow roots as part of the document. */
export interface AuditScope {
  /** Returns the element followed by its rendered ancestors, crossing slots and shadow hosts. */
  readonly ancestorsOf: (element: Element) => readonly Element[];
  /** Like `ancestorsOf`, without `display: contents` elements, whose background, opacity, and clipping never apply. */
  readonly boxAncestorsOf: (element: Element) => readonly Element[];
  readonly clipToOverflow: (
    element: Element,
    rect: SvgTextTargetRect
  ) => SvgTextTargetRect | null;
  readonly findById: (from: Element, id: string) => Element | null;
  readonly isInRoots: (element: Element) => boolean;
  readonly queryAll: (selector: string) => readonly Element[];
  readonly roots: readonly Element[];
  readonly selectorOf: (element: Element) => string;
  readonly svgTexts: readonly Element[];
  readonly svgs: readonly Element[];
  readonly trees: readonly (Document | ShadowRoot)[];
}

export interface SamplePaint {
  readonly color: string | null;
  readonly opacity: number;
  readonly overlay: boolean;
  readonly css: boolean;
}

export interface SvgTextTargetRect {
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
}

export interface SurfaceLookup {
  readonly scope: AuditScope;
  readonly targets: readonly {
    readonly elementIndex: number;
    readonly rect: SvgTextTargetRect;
    readonly corners: readonly (readonly [number, number])[] | undefined;
    readonly compoundUse: boolean;
  }[];
}

declare global {
  interface Window {
    readonly axe?: {
      readonly run?: typeof axe.run;
      readonly setup?: (node?: Document | Element) => void;
      readonly teardown?: () => void;
      readonly utils?: {
        readonly getSelector?: (node: Element) => string | string[];
      };
    };
  }
}

/** Browser-executed factory for the scope object every collector shares, so text indices resolve to the same elements in each of them. */
export const createAuditScope = (roots: readonly Element[]) => {
  const trees: (Document | ShadowRoot)[] = [document];
  const hosts = new Map<Node, Element>();
  const getSelector = window.axe?.utils?.getSelector;

  // Gap: querySelectorAll matches only descendants in its own tree, so visit each open shadowRoot from the light-DOM root; the array grows while it is iterated to reach nested roots, and ancestorsOf rejoins the trees through slots and hosts. https://dom.spec.whatwg.org/#dom-parentnode-queryselectorall
  for (const tree of trees) {
    for (const element of tree.querySelectorAll("*")) {
      if (element.shadowRoot !== null) {
        trees.push(element.shadowRoot);
        hosts.set(element.shadowRoot, element);
      }
    }
  }

  const queryAll = (selector: string) =>
    trees.flatMap((tree) => [...tree.querySelectorAll(selector)]);

  const ancestorsOf = (element: Element) => {
    const ancestors: Element[] = [];
    let current: Element | null = element;

    while (current !== null) {
      ancestors.push(current);
      current =
        current.assignedSlot ??
        current.parentElement ??
        hosts.get(current.getRootNode()) ??
        null;
    }

    return ancestors;
  };

  return {
    ancestorsOf,
    boxAncestorsOf: (element) =>
      ancestorsOf(element).filter(
        (ancestor) => getComputedStyle(ancestor).display !== "contents"
      ),
    clipToOverflow: (element, rect) => {
      let { bottom, left, right, top } = rect;

      for (const ancestor of ancestorsOf(element)) {
        if (
          ancestor === document.body ||
          ancestor === document.documentElement
        ) {
          continue;
        }

        const style = getComputedStyle(ancestor);

        if (
          style.display === "contents" ||
          (style.overflowX === "visible" && style.overflowY === "visible")
        ) {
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
    },
    findById: (from, id) => {
      const selector = `#${CSS.escape(id)}`;
      const tree = trees.find((candidate) => candidate === from.getRootNode());

      return tree?.querySelector(selector) ?? document.querySelector(selector);
    },
    isInRoots: (element) =>
      ancestorsOf(element).some((ancestor) => roots.includes(ancestor)),
    queryAll,
    roots,
    selectorOf: (element) =>
      [getSelector?.(element) ?? element.tagName.toLowerCase()]
        .flat()
        .join(" >>> "),
    svgTexts: queryAll("svg text, svg use"),
    svgs: queryAll("svg"),
    trees,
  } satisfies AuditScope;
};
