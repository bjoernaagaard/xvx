import type axe from "axe-core";

export interface ScreenBox {
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
}

export interface VisibleTextInfo {
  readonly nodes: readonly Text[];
  readonly owners: readonly Element[];
  readonly text: string;
}

/** Page-side view of the audited DOM that treats open shadow roots as part of the document. */
export interface AuditScope {
  /** Returns the element followed by its rendered ancestors, crossing slots and shadow hosts. */
  readonly ancestorsOf: (element: Element) => readonly Element[];
  /** Like `ancestorsOf`, without `display: contents` elements, whose background, opacity, and clipping never apply. */
  readonly boxAncestorsOf: (element: Element) => readonly Element[];
  /** Intersects a screen box with overflow-clipping (`hidden`/`clip`) ancestors, returning `null` if empty. */
  readonly clipRect: (
    element: Element,
    rect: ScreenBox,
    includeSelf: boolean
  ) => ScreenBox | null;
  readonly findById: (from: Element, id: string) => Element | null;
  readonly isInRoots: (element: Element) => boolean;
  readonly isVisible: (element: Element) => boolean;
  readonly queryAll: (selector: string) => readonly Element[];
  readonly roots: readonly Element[];
  readonly selectorOf: (element: Element) => string;
  readonly svgTexts: readonly Element[];
  readonly svgs: readonly Element[];
  /** Collects visible non-empty text nodes, their parent elements, and concatenated text inside an element. */
  readonly visibleTextOf: (
    element: Element,
    excludeContainers?: string
  ) => VisibleTextInfo;
}

export interface TextLookup {
  readonly indices: readonly number[];
  readonly scope: AuditScope;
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
  const VISIBILITY = { opacityProperty: true, visibilityProperty: true };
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

  const isVisible = (element: Element) => element.checkVisibility(VISIBILITY);

  const ancestorsOf = (element: Element) => {
    const ancestors: Element[] = [];

    for (
      let cur: Element | null = element;
      cur !== null;
      cur =
        cur.assignedSlot ??
        cur.parentElement ??
        hosts.get(cur.getRootNode()) ??
        null
    ) {
      ancestors.push(cur);
    }

    return ancestors;
  };

  const boxAncestorsOf = (element: Element) =>
    ancestorsOf(element).filter(
      (ancestor) => getComputedStyle(ancestor).display !== "contents"
    );

  const clipRect = (
    element: Element,
    rect: ScreenBox,
    includeSelf: boolean
  ) => {
    let { bottom, left, right, top } = rect;
    const list = boxAncestorsOf(element);

    for (const ancestor of includeSelf ? list : list.slice(1)) {
      const { overflowX, overflowY } = getComputedStyle(ancestor);
      const clipX = overflowX === "hidden" || overflowX === "clip";
      const clipY = overflowY === "hidden" || overflowY === "clip";

      if (!clipX && !clipY) {
        continue;
      }

      const bounds = ancestor.getBoundingClientRect();

      if (clipX) {
        left = Math.max(left, bounds.left);
        right = Math.min(right, bounds.right);
      }

      if (clipY) {
        top = Math.max(top, bounds.top);
        bottom = Math.min(bottom, bounds.bottom);
      }
    }

    return right > left && bottom > top ? { bottom, left, right, top } : null;
  };

  const visibleTextOf = (element: Element, excludeContainers?: string) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    const owners: Element[] = [];
    const seen = new Set<Element>();
    let raw = "";

    for (
      let node = walker.nextNode();
      node !== null;
      node = walker.nextNode()
    ) {
      const owner = node instanceof Text ? node.parentElement : null;
      const value = node.nodeValue ?? "";

      if (
        !(node instanceof Text) ||
        owner === null ||
        value.trim().length === 0 ||
        !isVisible(owner) ||
        (excludeContainers !== undefined &&
          owner.closest(excludeContainers) !== null)
      ) {
        continue;
      }

      nodes.push(node);
      raw += value;

      if (!seen.has(owner)) {
        seen.add(owner);
        owners.push(owner);
      }
    }

    return { nodes, owners, text: raw.trim() } satisfies VisibleTextInfo;
  };

  return {
    ancestorsOf,
    boxAncestorsOf,
    clipRect,
    findById: (from, id) => {
      const selector = `#${CSS.escape(id)}`;
      const tree = trees.find((candidate) => candidate === from.getRootNode());

      return tree?.querySelector(selector) ?? document.querySelector(selector);
    },
    isInRoots: (element) =>
      ancestorsOf(element).some((ancestor) => roots.includes(ancestor)),
    isVisible,
    queryAll,
    roots,
    selectorOf: (element) =>
      [getSelector?.(element) ?? element.tagName.toLowerCase()]
        .flat()
        .join(" >>> "),
    svgTexts: queryAll("svg text"),
    svgs: queryAll("svg"),
    visibleTextOf,
  } satisfies AuditScope;
};
