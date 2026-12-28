import { Predicate } from "effect";
import type { Runtime } from "vega";
import { expressionInterpreter } from "vega-interpreter";

import { SpecLintError } from "./spec-error.ts";

const MAX_VALUES = 50_000;

const UNBOUNDED = new Set([
  "cross",
  "force",
  "wordcloud",
  "contour",
  "kde2d",
  "isocontour",
]);

const UNSUPPORTED_CALLS = new Set([
  "timeSequence",
  "utcSequence",
  "modify",
  "setdata",
]);

const stop = (): never => {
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
  let remaining = 2_000_000;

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
  readonly cross?: unknown;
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
    !within(params.base ?? 10, 2, 1000) ||
    !within(params.step ?? 1, Number.MIN_VALUE, Number.MAX_VALUE)
  ) {
    stop();
  }
};

const checkScale = (
  { bins, schemeCount }: RuntimeParams,
  operators: Runtime["operators"]
) => {
  if (!within(schemeCount ?? 1, 1, MAX_VALUES)) {
    stop();
  }

  if (bins === undefined || Array.isArray(bins)) {
    return;
  }

  const proxy = isReference(bins)
    ? operators.find((op) => op.id === bins.$ref)
    : undefined;

  const source = proxy?.type === "proxy" ? proxy.params?.["value"] : undefined;

  const bin = isReference(source)
    ? operators.find((op) => op.id === source.$ref)
    : undefined;

  const settings: RuntimeParams = bin?.params ?? {};

  if (
    bin?.type !== "bin" ||
    settings.step !== undefined ||
    settings.steps !== undefined
  ) {
    stop();
  }
};

const isDelimited = (value: unknown): value is { type: string } =>
  Predicate.isObject(value) &&
  "type" in value &&
  ["csv", "tsv", "dsv"].includes(String(value["type"]));

const checkOperator = (
  op: Runtime["operators"][number],
  operators: Runtime["operators"]
) => {
  const params: RuntimeParams = op.params ?? {};

  if (
    UNBOUNDED.has(op.type) ||
    (params.cross !== undefined && params.cross !== false) ||
    (op.type === "graticule" &&
      Object.entries(params).some(
        ([key, value]) => key !== "pulse" && value !== undefined
      )) ||
    (Predicate.isNumber(params.count) && params.count > MAX_VALUES)
  ) {
    stop();
  }

  if (op.type === "sequence") {
    return countSequence(params);
  }

  if (op.type === "bin") {
    checkBins(params);
  }

  if (op.type === "scale") {
    checkScale(params, operators);
  }

  // SAFETY: d3-dsv compiles a row converter from the input header.
  if (
    op.type === "collect" &&
    Predicate.isObject(op.value) &&
    "$ingest" in op.value
  ) {
    if (isDelimited(op.value.$format)) {
      stop();
    }

    return Array.isArray(op.value.$ingest) ? op.value.$ingest.length : 0;
  }

  if (op.type === "load" && isDelimited(params.format)) {
    stop();
  }

  return 0;
};

/** Rejects expansive operators before View construction. Synchronous transforms, regexes and
 * arbitrary combinations of operators still require OS isolation for hard CPU and memory limits.
 */
export const checkRuntime = (runtime: Runtime) => {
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

      budget -= 1 + checkOperator(op, flow.operators);

      if (budget < 0) {
        stop();
      }
    }
  }
};
