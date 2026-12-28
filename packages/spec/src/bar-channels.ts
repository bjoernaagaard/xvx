import { Predicate, Schema } from "effect";
import { parseExpression } from "vega";

import type { InheritedContext } from "./compiled-marks.ts";
import type { scaleTypeSchema } from "./dataset-lineage.ts";
import { endpointObjectSchema, toRuleArray } from "./mark-encoding.ts";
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

const baseline = (
  anchor: EndpointObject,
  origin: number | string | null | undefined,
  raw: boolean
) => {
  if (!raw) {
    return (
      anchor.signal !== undefined ||
      anchor.value !== undefined ||
      anchor.group !== undefined
    );
  }

  if (anchor.scale !== undefined) {
    return anchor.value === 0;
  }

  if (origin === null || origin === undefined) {
    return false;
  }

  const group = Predicate.isObject(anchor.field)
    ? anchor.field["group"]
    : anchor.group;

  return (
    group === origin || anchor.value === origin || anchor.signal === origin
  );
};

interface VisitableExpression {
  readonly visit: (
    visitor: (node: { type: string; name?: string }) => boolean
  ) => number | undefined;
}

// Gap: Vega AST nodes implement visit in addition to the declared ESTree fields.
const isVisitable = (ast: unknown): ast is VisitableExpression =>
  Predicate.isObject(ast) &&
  "visit" in ast &&
  Predicate.isFunction(ast["visit"]);

const dynamic = (rule: ProductionRule | undefined) =>
  toRuleArray(rule).some((entry) => {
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

const possibleMeasure = (rule: ProductionRule | undefined) =>
  dynamic(rule) ||
  toRuleArray(rule).some(
    (entry) => entry.field !== undefined && entry.scale !== undefined
  );

const ambiguous = (
  first: ProductionRule | undefined,
  second: ProductionRule | undefined,
  length: ProductionRule | undefined
) => {
  if (first && second) {
    return possibleMeasure(first) || possibleMeasure(second);
  }

  if ([first, second, length].some(dynamic)) {
    return true;
  }

  return (
    possibleMeasure(first) &&
    toRuleArray(length).some((entry) => entry.signal !== undefined)
  );
};

/** Distinguishes inapplicable intervals (false) from ambiguous magnitude encodings (null). */
export const barScale = (
  update: typeof channelsSchema.Type,
  axis: "x" | "y",
  ctx: InheritedContext,
  stacks: ReadonlySet<string>,
  dataName: string
) => {
  const first = update[axis];
  const second = axis === "y" ? update.y2 : update.x2;
  const length = axis === "y" ? update.height : update.width;

  if (
    !Schema.is(endpointObjectSchema)(first) ||
    !Schema.is(endpointObjectSchema)(second)
  ) {
    return ctx.raw && ambiguous(first, second, length) ? null : false;
  }

  if (ctx.raw && [first, second].some(dynamic)) {
    return null;
  }

  const [measure, anchor] = Predicate.isString(first.field)
    ? [first, second]
    : [second, first];

  const { scale, field } = measure;

  if (
    !Predicate.isString(field) ||
    scale === undefined ||
    (anchor.scale !== undefined && anchor.scale !== scale)
  ) {
    return false;
  }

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

  return baseline(anchor, ctx.origins.get(scale), ctx.raw) ? scale : false;
};
