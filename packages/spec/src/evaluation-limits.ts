import { Predicate, Schema } from "effect";
import type { Runtime, Scope } from "vega";
import { expressionInterpreter } from "vega-interpreter";

import { SpecLintError } from "./spec-error.ts";

export const MAX_WORK = 2_000_000;
export const MAX_VALUES = 50_000;

const UNBOUNDED = new Set([
  "force",
  "wordcloud",
  "contour",
  "kde2d",
  "isocontour",
]);

const UNSUPPORTED_CALLS = new Set(["timeSequence", "utcSequence"]);

export const stop = (): never => {
  throw new SpecLintError({
    cause: "Offline evaluation limit",
    stage: "limits",
  });
};

const within = (value: unknown, min: number, max: number): value is number =>
  Predicate.isNumber(value) && value >= min && value <= max;

interface Sequence {
  readonly start?: unknown;
  readonly stop?: unknown;
  readonly step?: unknown;
}

const countSequence = ({ start, stop: stopValue, step = 1 }: Sequence) => {
  if (
    !Predicate.isNumber(start) ||
    !Predicate.isNumber(stopValue) ||
    !Predicate.isNumber(step) ||
    step === 0
  ) {
    return stop();
  }

  const count = Math.ceil(Math.abs((stopValue - start) / step));

  return within(count, 0, MAX_VALUES) ? count : stop();
};

interface ExpressionNode {
  readonly type: string;
  readonly callee?: { readonly name: string };
  readonly arguments?: readonly { readonly value?: unknown }[];
}

interface Expression {
  readonly ast: {
    readonly visit: (visitor: (node: ExpressionNode) => void) => void;
  };
}

const inspectCall = (node: ExpressionNode) => {
  if (node.type !== "CallExpression") {
    return 0;
  }

  const name = node.callee?.name;
  const args = node.arguments ?? [];

  if (name === "sequence") {
    const [a, b, c] = args;

    if (args.length > 3 || (c && c.value === undefined)) {
      stop();
    }

    return args.length === 1
      ? countSequence({ start: 0, stop: a?.value })
      : countSequence({ start: a?.value, stop: b?.value, step: c?.value });
  }

  if (
    name !== undefined &&
    (UNSUPPORTED_CALLS.has(name) ||
      (name === "range" && Predicate.isNumber(args[0]?.value)))
  ) {
    stop();
  }

  return 0;
};

type Input = Expression | { channels: Record<string, Expression> };

type Evaluator = (
  ...args: unknown[]
) => object | number | boolean | string | null | undefined;

type Build = (
  context: { readonly functions: object },
  input: Input
) => Evaluator;

/** Checks native Vega ASTs before interpretation and budgets work per View, including nested groups. */
export const boundedInterpreter = () => {
  let remaining = MAX_WORK;

  const guard =
    (build: Build) =>
    (context: { readonly functions: object }, input: Input) => {
      let cost = 1;

      const expressions =
        "channels" in input ? Object.values(input.channels) : [input];

      const inspect = (node: ExpressionNode) => {
        cost += inspectCall(node);
      };

      for (const expression of expressions) {
        expression.ast.visit(inspect);
      }

      const evaluate = build(context, input);

      return (...args: unknown[]) => {
        remaining -= cost;

        if (remaining < 0) {
          stop();
        }

        return evaluate(...args);
      };
    };

  return {
    encode: guard(expressionInterpreter.encode),
    event: guard(expressionInterpreter.event),
    handler: guard(expressionInterpreter.handler),
    operator: guard(expressionInterpreter.operator),
    parameter: guard(expressionInterpreter.parameter),
  };
};

interface RuntimeParams extends Sequence {
  readonly pulse?: unknown;
  readonly subflow?: unknown;
  readonly bins?: unknown;
  readonly maxbins?: unknown;
  readonly base?: unknown;
  readonly schemeCount?: unknown;
  readonly minsteps?: unknown;
  readonly maxsteps?: unknown;
  readonly count?: unknown;
  readonly format?: unknown;
  readonly steps?: unknown;
}

const hasSubflow = (value: unknown): value is { $subflow: Runtime } =>
  Predicate.isObject(value) &&
  "$subflow" in value &&
  Predicate.isObject(value["$subflow"]) &&
  "operators" in value["$subflow"] &&
  Array.isArray(value["$subflow"]["operators"]);

const isReference = (value: unknown): value is { $ref: string | number } =>
  Predicate.isObject(value) && "$ref" in value;

const checkBins = (params: RuntimeParams) => {
  if (
    !within(params.maxbins ?? 20, 1, MAX_VALUES) ||
    !within(params.base ?? 10, 2, 1000)
  ) {
    stop();
  }
};

const formatType = Schema.Literals(["json", "topojson", "treejson"]);

const isJsonFormat = Schema.is(
  Schema.Struct({
    type: Schema.optional(formatType),
    signal: Schema.optional(Schema.Never),
  })
);

const formatExpression = Schema.Struct({
  type: Schema.Literal("ObjectExpression"),
  properties: Schema.Array(
    Schema.Struct({
      key: Schema.Struct({ value: Schema.String }),
      value: Schema.Struct({
        type: Schema.String,
        value: Schema.optional(Schema.Unknown),
      }),
    })
  ),
});

/** Permits only explicit JSON readers or Vega's default JSON reader. */
export const checkFormat = (value: RuntimeParams["format"]) => {
  // SAFETY: d3-dsv compiles a row converter from the input header.
  if (value !== undefined && !isJsonFormat(value)) {
    stop();
  }
};

const checkLoad = ({ format }: RuntimeParams, flow: Runtime) => {
  if (!isReference(format)) {
    checkFormat(format);

    return;
  }

  const op = flow.operators.find((entry) => entry.id === format.$ref);
  const ast = op?.type === "operator" ? op.update?.ast : undefined;

  const properties = Schema.is(formatExpression)(ast) ? ast.properties : stop();

  for (const { key, value } of properties) {
    if (
      key.value === "type" &&
      (value.type !== "Literal" || !Schema.is(formatType)(value.value))
    ) {
      stop();
    }
  }
};

/** Inspect each compiled scope before Vega turns format objects into operator references. */
export const checkScope = (scope: Scope, raw: boolean) => {
  for (const dataset of scope.data ?? []) {
    if ("format" in dataset) {
      checkFormat(dataset.format);
    }
  }

  for (const axis of scope.axes ?? []) {
    const count = axis.tickCount;

    if (
      Predicate.isObject(count) &&
      "signal" in count &&
      (raw ||
        !Predicate.isString(count.signal) ||
        !/^ceil\([\w]+\/\d+\)$/u.test(count.signal))
    ) {
      stop();
    }
  }

  for (const mark of scope.marks ?? []) {
    if (mark.type === "group") {
      checkScope(mark, raw);
    }
  }
};

const checkSampling = (params: RuntimeParams) => {
  for (const count of [params.steps, params.minsteps, params.maxsteps]) {
    if (count !== undefined && !within(count, 1, MAX_VALUES)) {
      stop();
    }
  }
};

const configured = (params: RuntimeParams) =>
  Object.entries(params).some(
    ([key, value]) => key !== "pulse" && value !== undefined
  );

const checkExpansion = (type: string, params: RuntimeParams, raw: boolean) => {
  if (
    UNBOUNDED.has(type) ||
    (raw && type === "axisticks" && isReference(params.count)) ||
    (type === "graticule" && configured(params)) ||
    (Predicate.isNumber(params.count) && params.count > MAX_VALUES)
  ) {
    stop();
  }
};

const checkOperator = (
  op: Runtime["operators"][number],
  raw: boolean,
  flow: Runtime
) => {
  const params: RuntimeParams = op.params ?? {};

  checkExpansion(op.type, params, raw);

  if (op.type === "sequence") {
    return countSequence(params);
  }

  if (op.type === "bin") {
    checkBins(params);
  }

  if (op.type === "scale" && !within(params.schemeCount ?? 1, 1, MAX_VALUES)) {
    stop();
  }

  if (op.type === "kde" || op.type === "density") {
    checkSampling(params);
  }

  if (
    op.type === "collect" &&
    Predicate.isObject(op.value) &&
    "$format" in op.value
  ) {
    checkFormat(op.value.$format);
  }

  if (op.type === "load") {
    checkLoad(params, flow);
  }

  return 0;
};

/** Rejects expansive operators before View construction. Synchronous transforms, regexes and
 * arbitrary combinations of operators still require OS isolation for hard CPU and memory limits.
 */
export const checkRuntime = (runtime: Runtime, raw: boolean) => {
  let budget = MAX_VALUES;
  const pending = [runtime];

  while (pending.length > 0) {
    const flow = pending.pop();

    if (!flow) {
      break;
    }

    for (const op of flow.operators) {
      const params: RuntimeParams = op.params ?? {};

      if (hasSubflow(params.subflow)) {
        pending.push(params.subflow.$subflow);
      }

      budget -= 1 + checkOperator(op, raw, flow);

      if (budget < 0) {
        stop();
      }
    }
  }

  return budget;
};
