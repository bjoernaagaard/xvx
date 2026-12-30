import { Predicate, Schema } from "effect";
import { array, parseExpression } from "vega";

import type { InheritedContext } from "./compiled-marks.ts";
import type { scaleTypeSchema } from "./dataset-lineage.ts";
import { endpointObjectSchema } from "./mark-encoding.ts";
import type {
  channelsSchema,
  EndpointObject,
  ProductionRule,
} from "./mark-encoding.ts";

/** Returns the range edge that corresponds to the start of the domain. */
export const scaleOrigin = ({
  range,
  reverse,
}: typeof scaleTypeSchema.Type) => {
  if (reverse !== undefined && !Predicate.isBoolean(reverse)) {
    return null;
  }

  if (range === "height") {
    return reverse === true ? 0 : "height";
  }

  if (range === "width") {
    return reverse === true ? "width" : 0;
  }

  if (!Array.isArray(range)) {
    return null;
  }

  const edge: unknown = reverse === true ? range.at(-1) : range[0];

  if (Predicate.isNumber(edge)) {
    return edge;
  }

  return Predicate.isObject(edge) &&
    "signal" in edge &&
    Predicate.isString(edge["signal"])
    ? edge["signal"]
    : null;
};

const MAGNITUDE_SCALES = new Set(["linear", "pow", "sqrt", "symlog"]);

const isMagnitude = (
  ctx: InheritedContext,
  scale: string | undefined
): scale is string =>
  scale !== undefined && MAGNITUDE_SCALES.has(ctx.scales.get(scale) ?? "");

const plotEdge = (
  anchor: EndpointObject,
  origin: number | string | null | undefined
) => {
  if (origin === null || origin === undefined) {
    return null;
  }

  const group = Predicate.isObject(anchor.field)
    ? anchor.field["group"]
    : anchor.group;

  const edge = group ?? anchor.signal ?? anchor.value;

  if (edge === origin) {
    return true;
  }

  if (Predicate.isNumber(edge)) {
    return edge === 0 || Predicate.isNumber(origin) ? false : null;
  }

  if (edge === "width" || edge === "height") {
    return origin === 0 ? false : null;
  }

  return false;
};

const baseline = (
  anchor: EndpointObject,
  ctx: InheritedContext,
  scale: string
) => {
  if (!ctx.raw) {
    return (
      anchor.signal !== undefined ||
      anchor.value === 0 ||
      anchor.group !== undefined
    );
  }

  if (anchor.scale !== undefined) {
    return anchor.value === 0 ? true : null;
  }

  return plotEdge(anchor, ctx.origins.get(scale));
};

interface VisitableExpression {
  readonly visit: (
    visitor: (node: { type: string; name?: string }) => boolean
  ) => number | undefined;
}

// Gap: Vega AST nodes implement visit in addition to the declared ESTree fields (https://github.com/vega/vega/blob/main/packages/vega-expression/index.d.ts).
const isVisitable = (ast: unknown): ast is VisitableExpression =>
  Predicate.isObject(ast) &&
  "visit" in ast &&
  Predicate.isFunction(ast["visit"]);

const signalKind = ({ signal }: EndpointObject) => {
  if (signal === undefined) {
    return null;
  }

  const ast = parseExpression(signal);

  if (!isVisitable(ast)) {
    return null;
  }

  const uses = (name: string) =>
    ast.visit((node) => node.type === "Identifier" && node.name === name) === 1;

  if (uses("datum")) {
    return "dynamic";
  }

  if (!uses("scale")) {
    return null;
  }

  return uses("domain") ? "domain" : "dynamic";
};

const signalBaseline = (
  measure: EndpointObject,
  axis: "x" | "y",
  ctx: InheritedContext
) => {
  const { scale } = measure;

  if (
    !Predicate.isString(measure.field) ||
    !isMagnitude(ctx, scale) ||
    ctx.localScales.has(scale)
  ) {
    return null;
  }

  const origin = ctx.rangeStart(scale);
  const farEdge = axis === "x" ? "x2" : "y2";

  return Predicate.isNumber(origin) &&
    ctx.scenes.length > 0 &&
    ctx.scenes.every(
      (scene) =>
        scene !== undefined &&
        scene.items.length > 0 &&
        scene.items.every(
          (item) =>
            item[axis] === origin ||
            (Predicate.hasProperty(item, farEdge) && item[farEdge] === origin)
        )
    )
    ? scale
    : null;
};

const scaledField = (rule: ProductionRule | undefined, ctx: InheritedContext) =>
  array(rule).some(
    (entry) => entry.field !== undefined && isMagnitude(ctx, entry.scale)
  );

const ambiguous = (
  first: ProductionRule | undefined,
  second: ProductionRule | undefined,
  length: ProductionRule | undefined,
  ctx: InheritedContext
) => {
  if (
    [first, second].flatMap(array).some((entry) => signalKind(entry) !== null)
  ) {
    return true;
  }

  if (first && second) {
    return scaledField(first, ctx) || scaledField(second, ctx);
  }

  return (
    scaledField(first, ctx) &&
    array(length).some((entry) => entry.signal !== undefined)
  );
};

const stackedPair = (
  fields: ReadonlySet<string> | undefined,
  first: string,
  second: string
) => first !== second && fields?.has(first) === true && fields.has(second);

/** Distinguishes inapplicable intervals (false) from ambiguous magnitude encodings (null). */
export const barScale = (
  update: typeof channelsSchema.Type,
  axis: "x" | "y",
  ctx: InheritedContext,
  dataName: string
) => {
  const first = update[axis];
  const second = axis === "y" ? update.y2 : update.x2;
  const length = axis === "y" ? update.height : update.width;

  if (
    !Schema.is(endpointObjectSchema)(first) ||
    !Schema.is(endpointObjectSchema)(second)
  ) {
    return ctx.raw && ambiguous(first, second, length, ctx) ? null : false;
  }

  const [measure, anchor] = Predicate.isString(first.field)
    ? [first, second]
    : [second, first];

  if (ctx.raw) {
    const kind = signalKind(anchor);

    if (kind === "domain") {
      return signalBaseline(measure, axis, ctx);
    }

    if (kind !== null || signalKind(measure) !== null) {
      return null;
    }
  }

  const { scale, field } = measure;

  if (
    !Predicate.isString(field) ||
    !isMagnitude(ctx, scale) ||
    (anchor.scale !== undefined && anchor.scale !== scale)
  ) {
    return false;
  }

  if (Predicate.isString(anchor.field)) {
    if (ctx.lineage.dynamicStacks.has(dataName)) {
      return null;
    }

    return stackedPair(
      ctx.lineage.stackFields.get(dataName),
      field,
      anchor.field
    )
      ? scale
      : false;
  }

  const match = baseline(anchor, ctx, scale);

  return match === true ? scale : match;
};
