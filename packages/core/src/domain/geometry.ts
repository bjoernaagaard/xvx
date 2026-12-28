import RBush from "rbush";

export interface LabelBox {
  readonly id: string;
  readonly maxX: number;
  readonly maxY: number;
  readonly minX: number;
  readonly minY: number;
  readonly text: string;
}

export interface LabelOverlap {
  readonly a: LabelBox;
  readonly b: LabelBox;
  readonly overlapArea: number;
}

interface IndexedBox extends LabelBox {
  readonly order: number;
}

const intersectionArea = (a: LabelBox, b: LabelBox) => {
  const width = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const height = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);

  return width > 0 && height > 0 ? width * height : 0;
};

/** Detects pairwise overlapping text or annotation boxes via an R-tree index. */
export const findLabelOverlaps = (
  boxes: readonly LabelBox[],
  minAreaPx = 4
) => {
  const indexed: IndexedBox[] = boxes.map((box, order) => ({ ...box, order }));
  const tree = new RBush<IndexedBox>();
  tree.load(indexed);

  const overlaps: LabelOverlap[] = [];

  for (const box of indexed) {
    for (const candidate of tree.search(box)) {
      if (candidate.order <= box.order) {
        continue;
      }

      const area = intersectionArea(box, candidate);

      if (area >= minAreaPx) {
        overlaps.push({ a: box, b: candidate, overlapArea: area });
      }
    }
  }

  return overlaps;
};
