export type Point2D = readonly [number, number];

const polygonSignedArea = (poly: readonly Point2D[]) => {
  let sum = 0;

  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];

    if (a !== undefined && b !== undefined) {
      sum += a[0] * b[1] - b[0] * a[1];
    }
  }

  return sum / 2;
};

const ensureCounterClockwise = (poly: readonly Point2D[]) =>
  polygonSignedArea(poly) < 0 ? [...poly].toReversed() : poly;

const clipAgainstEdge = (
  subject: readonly Point2D[],
  edgeStart: Point2D,
  edgeEnd: Point2D
) => {
  const output: Point2D[] = [];
  const ex = edgeEnd[0] - edgeStart[0];
  const ey = edgeEnd[1] - edgeStart[1];

  const side = (point: Point2D) =>
    ex * (point[1] - edgeStart[1]) - ey * (point[0] - edgeStart[0]);

  for (let i = 0; i < subject.length; i += 1) {
    const curr = subject[i];
    const prev = subject[(i + subject.length - 1) % subject.length];

    if (curr === undefined || prev === undefined) {
      continue;
    }

    const currSide = side(curr);
    const prevSide = side(prev);

    if (currSide >= 0) {
      if (prevSide < 0) {
        const denom = prevSide - currSide;
        const ratio = denom === 0 ? 0 : prevSide / denom;

        output.push([
          prev[0] + ratio * (curr[0] - prev[0]),
          prev[1] + ratio * (curr[1] - prev[1]),
        ]);
      }

      output.push(curr);
    } else if (prevSide >= 0) {
      const denom = prevSide - currSide;
      const ratio = denom === 0 ? 0 : prevSide / denom;

      output.push([
        prev[0] + ratio * (curr[0] - prev[0]),
        prev[1] + ratio * (curr[1] - prev[1]),
      ]);
    }
  }

  return output;
};

// Gap: rbush indexes axis-aligned bounding boxes only, so rotated labels need exact convex-quad clipping to avoid false positives and inflated AABB overlap areas. https://github.com/mourner/rbush#readme
export const polygonIntersectionArea = (
  polyA: readonly Point2D[],
  polyB: readonly Point2D[]
) => {
  let clipped: readonly Point2D[] = ensureCounterClockwise(polyA);
  const clipPoly = ensureCounterClockwise(polyB);

  for (let i = 0; i < clipPoly.length && clipped.length > 0; i += 1) {
    const start = clipPoly[i];
    const end = clipPoly[(i + 1) % clipPoly.length];

    if (start !== undefined && end !== undefined) {
      clipped = clipAgainstEdge(clipped, start, end);
    }
  }

  return clipped.length >= 3 ? Math.abs(polygonSignedArea(clipped)) : 0;
};
