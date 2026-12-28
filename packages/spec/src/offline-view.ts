import { Predicate } from "effect";
import type { Schema } from "effect";
import { transforms, View } from "vega";
import type { Runtime, ViewOptions } from "vega";

import {
  MAX_VALUES,
  MAX_WORK,
  checkFormat,
  countSequence,
  stop,
} from "./evaluation-limits.ts";

interface Parameters {
  readonly bins?: {
    readonly start?: number;
    readonly stop?: number;
    readonly step?: number;
  };
  readonly domain?: readonly number[];
  readonly domainRaw?: readonly number[];
  readonly domainMin?: number;
  readonly domainMid?: number;
  readonly zero?: boolean;
  readonly nice?: boolean | number;
  readonly padding?: number;
  readonly domainMax?: number;
  readonly start?: number;
  readonly stop?: number;
  readonly step?: number;
  readonly count?: number | string | { readonly interval: string };
  readonly cross?: boolean;
  readonly groupby?: readonly ((row: Schema.Json) => string | number)[];
}

interface Pulse {
  readonly source?: readonly Schema.Json[];
}

interface Transform {
  transform: (params: Parameters, pulse: Pulse) => Pulse;
}

interface Dataflow {
  readonly add: (...args: unknown[]) => Transform;
  readonly parse: (...args: unknown[]) => readonly unknown[];
}

// Gap: Vega's View declarations omit inherited Dataflow.add and Dataflow.parse.
// Upstream: https://github.com/vega/vega/blob/main/packages/vega-typings/types/runtime/index.d.ts
const hasDataflow = (view: View): view is View & Dataflow =>
  "add" in view &&
  Predicate.isFunction(view.add) &&
  "parse" in view &&
  Predicate.isFunction(view.parse);

const inferredEdge = (params: Parameters, first: boolean) => {
  const index = first ? 0 : -1;

  if (params.domainRaw) {
    return params.domainRaw.at(index);
  }

  if (
    (params.nice !== undefined && params.nice !== false) ||
    (params.padding ?? 0) !== 0 ||
    params.domainMid !== undefined
  ) {
    return stop();
  }

  const bound = first ? params.domainMin : params.domainMax;
  const edge = params.domain?.at(index);

  if (bound !== undefined || edge === undefined || params.zero === false) {
    return bound ?? edge;
  }

  return first ? Math.min(0, edge) : Math.max(0, edge);
};

const checkScaleBins = (params: Parameters) => {
  const { bins } = params;

  if (!bins) {
    return;
  }

  if (Array.isArray(bins)) {
    if (bins.length > MAX_VALUES) {
      stop();
    }

    return;
  }

  const start = bins.start ?? inferredEdge(params, true);
  const end = bins.stop ?? inferredEdge(params, false);
  const { step } = bins;

  if (
    !Predicate.isNumber(start) ||
    !Predicate.isNumber(end) ||
    !Predicate.isNumber(step) ||
    !Number.isFinite(step) ||
    step <= 0 ||
    !(Math.abs(end - start) / step + 0.5 <= MAX_VALUES)
  ) {
    stop();
  }
};

const crossWork = (pulse: Pulse, groupby?: Parameters["groupby"]) => {
  const rows = pulse.source;

  if (!Array.isArray(rows)) {
    return stop();
  }

  if (!groupby) {
    return rows.length * rows.length;
  }

  if (groupby.length > 32 || rows.length * groupby.length > MAX_WORK) {
    return stop();
  }

  let product = 1;

  for (const accessor of groupby) {
    product *= new Set(rows.map(accessor)).size;

    if (product > MAX_WORK) {
      return stop();
    }
  }

  return product;
};

const checkTicks = ({ count }: Parameters) => {
  if (
    Predicate.isNumber(count) &&
    (!Number.isFinite(count) || count > MAX_VALUES)
  ) {
    stop();
  }

  if (Predicate.isObject(count) && !Predicate.isString(count.interval)) {
    stop();
  }
};

/** Guards resolved transform inputs per View, including operators instantiated by nested facets.
 * Delegates parsing, signal resolution and every transform to Vega without modifying global registries.
 */
export const createOfflineView = (
  runtime: Runtime,
  options: ViewOptions,
  rowBudget: number
) => {
  const base = View.prototype;

  if (!hasDataflow(base)) {
    return stop();
  }

  const { add, parse } = base;
  let rows = rowBudget;
  let products = MAX_WORK;

  const chargeRows = (count: number) => {
    rows -= count;

    if (rows < 0) {
      stop();
    }
  };

  class OfflineView extends View {
    parse(...args: unknown[]) {
      checkFormat(args[1]);
      const data = parse.apply(this, args);
      chargeRows(Array.isArray(data) ? data.length : 1);

      return data;
    }

    add(...args: unknown[]) {
      const operator = add.apply(this, args);
      const [type] = args;

      if (
        type !== transforms["scale"] &&
        type !== transforms["bin"] &&
        type !== transforms["sequence"] &&
        type !== transforms["legendentries"] &&
        type !== transforms["axisticks"] &&
        type !== transforms["aggregate"] &&
        type !== transforms["cross"]
      ) {
        return operator;
      }

      const { transform } = operator;
      operator.transform = (params, pulse) => {
        if (type === transforms["scale"]) {
          checkScaleBins(params);
        }

        if (
          type === transforms["bin"] &&
          params.step !== undefined &&
          (!Number.isFinite(params.step) || params.step <= 0)
        ) {
          stop();
        }

        if (
          type === transforms["axisticks"] ||
          type === transforms["legendentries"]
        ) {
          checkTicks(params);
        }

        if (type === transforms["sequence"]) {
          chargeRows(countSequence(params));
        }

        if (type === transforms["cross"] || (params.cross ?? false)) {
          products -= crossWork(pulse, params.groupby);

          if (products < 0) {
            stop();
          }
        }

        return transform.call(operator, params, pulse);
      };

      return operator;
    }
  }

  return new OfflineView(runtime, options);
};
