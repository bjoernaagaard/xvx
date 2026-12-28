import { isTransparentColor } from "@xvx/core";
import { Schema, Predicate } from "effect";
import { array } from "vega";
import type { Scene } from "vega";

export const endpointObjectSchema = Schema.Struct({
  field: Schema.optional(
    Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.Unknown)])
  ),
  group: Schema.optional(Schema.String),
  scale: Schema.optional(Schema.String),
  signal: Schema.optional(Schema.String),
  test: Schema.optional(Schema.String),
  value: Schema.optional(Schema.Unknown),
});

const productionRuleSchema = Schema.Union([
  endpointObjectSchema,
  Schema.Array(endpointObjectSchema),
]);

export const channelsSchema = Schema.Struct({
  height: Schema.optional(productionRuleSchema),
  width: Schema.optional(productionRuleSchema),
  fill: Schema.optional(productionRuleSchema),
  fillOpacity: Schema.optional(productionRuleSchema),
  opacity: Schema.optional(productionRuleSchema),
  stroke: Schema.optional(productionRuleSchema),
  x: Schema.optional(productionRuleSchema),
  x2: Schema.optional(productionRuleSchema),
  y: Schema.optional(productionRuleSchema),
  y2: Schema.optional(productionRuleSchema),
  startAngle: Schema.optional(productionRuleSchema),
  endAngle: Schema.optional(productionRuleSchema),
});

export type EndpointObject = typeof endpointObjectSchema.Type;

export type ProductionRule = typeof productionRuleSchema.Type;

const hasDataEncoding = (rules: readonly EndpointObject[]) =>
  rules.some(
    (entry) =>
      entry.scale !== undefined ||
      entry.field !== undefined ||
      entry.test !== undefined
  );

const isTransparentFillRule = (entry: EndpointObject) =>
  !hasDataEncoding([entry]) &&
  (entry.value === null ||
    (Predicate.isString(entry.value) && isTransparentColor(entry.value)));

const isTransparentFill = (
  fillRules: readonly EndpointObject[],
  fillOpacityRules: readonly EndpointObject[],
  strokeRules: readonly EndpointObject[]
) => {
  if (fillRules.length > 0 && fillRules.every(isTransparentFillRule)) {
    return true;
  }

  if (fillRules.length === 0 && strokeRules.length > 0) {
    return true;
  }

  return (
    fillOpacityRules.length > 0 &&
    fillOpacityRules.every(
      (entry) => !hasDataEncoding([entry]) && entry.value === 0
    )
  );
};

export const hasGeoAreaEncoding = (
  update: typeof channelsSchema.Type | undefined
) => {
  const fillRules = array(update?.fill);
  const fillOpacityRules = array(update?.fillOpacity);
  const opacityRules = array(update?.opacity);
  const strokeRules = array(update?.stroke);

  return (
    !isTransparentFill(fillRules, fillOpacityRules, strokeRules) &&
    (hasDataEncoding(fillRules) ||
      hasDataEncoding(fillOpacityRules) ||
      hasDataEncoding(opacityRules))
  );
};

const TWO_PI = 2 * Math.PI;
const WRAP_TOLERANCE = 1e-12;

type AngleInterval = [number, number];

const mergeIntervals = (raw: AngleInterval[]) => {
  if (raw.length === 0) {
    return null;
  }

  raw.sort(([a], [b]) => a - b);
  const merged: AngleInterval[] = [];

  for (const [lo, hi] of raw) {
    const prev = merged.at(-1);

    if (prev !== undefined && lo <= prev[1]) {
      prev[1] = Math.max(prev[1], hi);
    } else {
      merged.push([lo, hi]);
    }
  }

  return merged;
};

const panelIntervals = (scene: Scene) => {
  const raw: AngleInterval[] = [];

  for (const item of scene.items) {
    const a: unknown = "startAngle" in item ? item.startAngle : undefined;
    const b: unknown = "endAngle" in item ? item.endAngle : undefined;

    if (
      !Predicate.isNumber(a) ||
      !Predicate.isNumber(b) ||
      !Number.isFinite(a) ||
      !Number.isFinite(b)
    ) {
      return null;
    }

    const lo = Math.min(a, b);
    const hi = Math.max(a, b);

    if (hi > lo) {
      raw.push([lo, hi]);
    }
  }

  return mergeIntervals(raw);
};

const intervalOverlap = (
  a: readonly AngleInterval[],
  b: readonly AngleInterval[],
  shift: number
) => {
  let overlap = 0;
  let i = 0;
  let j = 0;

  while (i < a.length && j < b.length) {
    const left = a[i];
    const right = b[j];

    if (left === undefined || right === undefined) {
      break;
    }

    const b0 = right[0] + shift;
    const b1 = right[1] + shift;
    const shared = Math.min(left[1], b1) - Math.max(left[0], b0);

    if (shared > 0) {
      overlap += shared;
    }

    if (left[1] < b1) {
      i += 1;
    } else {
      j += 1;
    }
  }

  return overlap;
};

const panelsOverlap = (
  a: readonly AngleInterval[],
  b: readonly AngleInterval[]
) => {
  if (intervalOverlap(a, b, 0) > 0) {
    return true;
  }

  const aFirst = a[0]?.[0];
  const bFirst = b[0]?.[0];

  if (aFirst === undefined || bFirst === undefined) {
    return false;
  }

  const base = Math.round((aFirst - bFirst) / TWO_PI);

  for (const period of [base - 1, base, base + 1]) {
    if (
      period !== 0 &&
      intervalOverlap(a, b, period * TWO_PI) > WRAP_TOLERANCE
    ) {
      return true;
    }
  }

  return false;
};

const findSplitPanels = (
  intervals: readonly (readonly AngleInterval[] | null)[],
  covered: readonly number[]
) => {
  const split = new Set<number>();

  for (let left = 0; left < covered.length; left += 1) {
    const i = covered[left];
    const a = i === undefined ? null : (intervals[i] ?? null);

    if (i === undefined || a === null) {
      continue;
    }

    for (let right = left + 1; right < covered.length; right += 1) {
      const j = covered[right];

      if (j === undefined || (split.has(i) && split.has(j))) {
        continue;
      }

      const b = intervals[j] ?? null;

      if (b !== null && !panelsOverlap(a, b)) {
        split.add(i);
        split.add(j);
      }
    }
  }

  return split;
};

/** Partitions sibling arc panels into independent panels and angularly disjoint split-pie panels. */
export const partitionPiePanels = (scenes: readonly Scene[]) => {
  const intervals = scenes.map(panelIntervals);
  const covered: number[] = [];
  let commonLo = Number.NEGATIVE_INFINITY;
  let commonHi = Number.POSITIVE_INFINITY;

  for (const [index, panel] of intervals.entries()) {
    const first = panel?.[0];

    if (first === undefined) {
      continue;
    }

    covered.push(index);
    commonLo = Math.max(commonLo, first[0]);
    commonHi = Math.min(commonHi, first[1]);
  }

  const split =
    covered.length > 1 && commonHi <= commonLo
      ? findSplitPanels(intervals, covered)
      : new Set<number>();

  const resolved: Scene[] = [];

  for (const [index, scene] of scenes.entries()) {
    if (!split.has(index)) {
      resolved.push(scene);
    }
  }

  return { hasSplit: split.size > 0, resolved };
};
