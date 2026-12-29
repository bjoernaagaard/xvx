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
  if (anchor.scale !== undefined) {
    if (anchor.value === 0) {
      return true;
    }

    return ctx.raw ? null : false;
  }

  if (!ctx.raw) {
    return (
      anchor.signal !== undefined ||
      anchor.value !== undefined ||
      anchor.group !== undefined ||
      Predicate.isObject(anchor.field)
    );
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

const scaleNameLiteral = Schema.Struct({
  type: Schema.Literal("Literal"),
  value: Schema.String,
});

const domainEdge = Schema.Struct({
  type: Schema.Literal("CallExpression"),
  callee: Schema.Struct({ name: Schema.Literal("scale") }),
  arguments: Schema.Tuple([
    scaleNameLiteral,
    Schema.Struct({
      type: Schema.Literal("MemberExpression"),
      object: Schema.Struct({
        type: Schema.Literal("CallExpression"),
        callee: Schema.Struct({ name: Schema.Literal("domain") }),
        arguments: Schema.Tuple([scaleNameLiteral]),
      }),
      property: Schema.Struct({
        type: Schema.Literal("Literal"),
        value: Schema.Literal(0),
      }),
    }),
  ]),
});

const domainEdgeScale = (pair: ReturnType<typeof resolveMeasureAnchor>) => {
  if (pair?.anchor.signal === undefined) {
    return null;
  }

  const expression = parseExpression(pair.anchor.signal);
  const { scale } = pair;

  return Schema.is(domainEdge)(expression) &&
    expression.arguments[0].value === scale &&
    expression.arguments[1].object.arguments[0].value === scale
    ? scale
    : null;
};

const dynamic = (rule: ProductionRule | undefined) =>
  array(rule).some((entry) => {
    if (entry.signal === undefined) {
      return false;
    }

    const ast = parseExpression(entry.signal);

    return (
      isVisitable(ast) &&
      ast.visit(
        (node) =>
          node.type === "Identifier" &&
          (node.name === "datum" || node.name === "scale")
      ) === 1
    );
  });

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
  if ([first, second].some(dynamic)) {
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

const usesBinField = (
  rule: ProductionRule | undefined,
  bins: ReadonlySet<string>
) =>
  array(rule).some(
    (entry) => Predicate.isString(entry.field) && bins.has(entry.field)
  );

const resolveMeasureAnchor = (
  first: EndpointObject,
  second: EndpointObject,
  ctx: InheritedContext
) => {
  const [measure, anchor] = Predicate.isString(first.field)
    ? [first, second]
    : [second, first];

  const { field, scale } = measure;

  if (
    !Predicate.isString(field) ||
    !isMagnitude(ctx, scale) ||
    (anchor.scale !== undefined && anchor.scale !== scale)
  ) {
    return null;
  }

  return { anchor, field, scale };
};

/** Distinguishes inapplicable intervals and binned axes (false) from ambiguous magnitude encodings (null). */
export const barScale = (
  update: typeof channelsSchema.Type,
  axis: "x" | "y",
  ctx: InheritedContext,
  bins: ReadonlySet<string>,
  stacks: ReadonlySet<string>,
  dataName: string
) => {
  const first = update[axis];
  const second = axis === "y" ? update.y2 : update.x2;
  const length = axis === "y" ? update.height : update.width;

  if (usesBinField(first, bins) || usesBinField(second, bins)) {
    return false;
  }

  if (
    !Schema.is(endpointObjectSchema)(first) ||
    !Schema.is(endpointObjectSchema)(second)
  ) {
    return ctx.raw && ambiguous(first, second, length, ctx) ? null : false;
  }

  const pair = resolveMeasureAnchor(first, second, ctx);

  if (ctx.raw && [first, second].some(dynamic)) {
    return domainEdgeScale(pair);
  }

  if (pair === null) {
    return false;
  }

  const { anchor, field, scale } = pair;

  if (Predicate.isString(anchor.field)) {
    if (ctx.lineage.dynamicStacks.has(dataName)) {
      return null;
    }

    return stacks.has(field) &&
      stacks.has(anchor.field) &&
      field !== anchor.field
      ? scale
      : false;
  }

  const match = baseline(anchor, ctx, scale);

  return match === true ? scale : match;
};
