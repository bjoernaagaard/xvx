import { Predicate, Schema } from "effect";
import { array } from "vega";

const scaleDomainFieldRefSchema = Schema.Struct({
  data: Schema.optional(Schema.String),
});

const scaleDomainSchema = Schema.Struct({
  data: Schema.optional(Schema.String),
  fields: Schema.optional(Schema.Array(Schema.Unknown)),
});

export const scaleTypeSchema = Schema.Struct({
  range: Schema.optional(Schema.Unknown),
  reverse: Schema.optional(Schema.Unknown),
  domain: Schema.optional(Schema.Union([scaleDomainSchema, Schema.Unknown])),
  name: Schema.String,
  type: Schema.optional(Schema.String),
});

const dataTransformSchema = Schema.Struct({
  as: Schema.optional(
    Schema.Union([Schema.String, Schema.Array(Schema.NullOr(Schema.String))])
  ),
  from: Schema.optional(Schema.String),
  offset: Schema.optional(Schema.Unknown),
  type: Schema.optional(Schema.String),
});

export const dataSetSchema = Schema.Struct({
  name: Schema.String,
  source: Schema.optional(
    Schema.Union([Schema.String, Schema.Array(Schema.String)])
  ),
  transform: Schema.optional(Schema.Array(dataTransformSchema)),
  url: Schema.optional(Schema.Unknown),
});

type DataSet = typeof dataSetSchema.Type;

type DataTransform = typeof dataTransformSchema.Type;

export interface DatasetLineage {
  readonly binFields: ReadonlyMap<string, ReadonlySet<string>>;
  readonly blockedDatasets: ReadonlySet<string>;
  readonly hierarchies: ReadonlySet<string>;
  readonly dynamicStacks: ReadonlySet<string>;
  readonly pieDatasets: ReadonlySet<string>;
  readonly splitPies: ReadonlySet<string>;
  readonly stackFields: ReadonlyMap<string, ReadonlySet<string>>;
}

const readTransformOutputs = (asField: DataTransform["as"]) => {
  if (Array.isArray(asField)) {
    return asField.filter((name): name is string => Predicate.isString(name));
  }

  if (Predicate.isString(asField)) {
    return [asField];
  }

  return [];
};

const applyTransformStep = (
  step: DataTransform,
  bins: Set<string>,
  stacks: Set<string>
) => {
  const outputs = readTransformOutputs(step.as);

  if (step.type === "bin") {
    for (const name of outputs.length > 0 ? outputs : ["bin0", "bin1"]) {
      bins.add(name);
    }
  }

  const isZeroBasedStack =
    step.offset === undefined ||
    step.offset === "zero" ||
    step.offset === "normalize";

  if (step.type === "stack" && isZeroBasedStack) {
    for (const name of outputs.length > 0 ? outputs : ["y0", "y1"]) {
      stacks.add(name);
    }
  }
};

const HIERARCHY = new Set(["partition", "treemap", "pack"]);

const applyDatasetEntry = (
  dataset: DataSet,
  binFields: Map<string, Set<string>>,
  stackFields: Map<string, Set<string>>,
  flags: {
    blockedDatasets: Set<string>;
    pieDatasets: Set<string>;
    splitPies: Set<string>;
    hierarchies: Set<string>;
    dynamicStacks: Set<string>;
  }
) => {
  const { blockedDatasets, pieDatasets, hierarchies, dynamicStacks } = flags;

  const sources = array(dataset.source);

  const bins = new Set(
    sources.flatMap((name) => [...(binFields.get(name) ?? [])])
  );

  const stacks = new Set(
    sources.flatMap((name) => [...(stackFields.get(name) ?? [])])
  );

  for (const names of Object.values(flags)) {
    if (sources.some((name) => names.has(name))) {
      names.add(dataset.name);
    } else {
      names.delete(dataset.name);
    }
  }

  if (dataset.url !== undefined) {
    blockedDatasets.add(dataset.name);
  }

  for (const step of dataset.transform ?? []) {
    if (step.type === "pie") {
      pieDatasets.add(dataset.name);
      flags.splitPies.delete(dataset.name);
    }

    if (HIERARCHY.has(step.type ?? "")) {
      hierarchies.add(dataset.name);
    }

    if (step.type === "stack" && Predicate.isObject(step.offset)) {
      dynamicStacks.add(dataset.name);
    }

    applyTransformStep(step, bins, stacks);

    if (
      step.type === "lookup" &&
      step.from !== undefined &&
      blockedDatasets.has(step.from)
    ) {
      blockedDatasets.add(dataset.name);
    }
  }

  binFields.set(dataset.name, bins);
  stackFields.set(dataset.name, stacks);
};

/** Builds per-dataset `bin`, `stack`, and external-URL lineage maps across Vega dataset chains. */
export const extendDatasetLineage = (
  datasets: readonly DataSet[] | undefined,
  parent?: DatasetLineage,
  facet?: { readonly name: string; readonly data: string }
) => {
  const binFields = new Map<string, Set<string>>();
  const stackFields = new Map<string, Set<string>>();

  const flags = {
    blockedDatasets: new Set(parent?.blockedDatasets),
    pieDatasets: new Set(parent?.pieDatasets),
    splitPies: new Set(parent?.splitPies),
    hierarchies: new Set(parent?.hierarchies),
    dynamicStacks: new Set(parent?.dynamicStacks),
  };

  for (const [name, fields] of parent?.binFields ?? []) {
    binFields.set(name, new Set(fields));
  }

  for (const [name, fields] of parent?.stackFields ?? []) {
    stackFields.set(name, new Set(fields));
  }

  if (facet) {
    applyDatasetEntry(
      { name: facet.name, source: facet.data },
      binFields,
      stackFields,
      flags
    );

    if (flags.pieDatasets.has(facet.name)) {
      flags.splitPies.add(facet.name);
    }
  }

  for (const dataset of datasets ?? []) {
    applyDatasetEntry(dataset, binFields, stackFields, flags);
  }

  return {
    ...flags,
    binFields,
    stackFields,
  } satisfies DatasetLineage;
};

/** Extracts dataset names referenced by a compiled Vega scale domain. */
export const collectScaleDatasets = (
  rawScales: readonly unknown[] | undefined,
  parent?: ReadonlyMap<string, ReadonlySet<string>>
) => {
  const result = new Map<string, ReadonlySet<string>>(parent);

  for (const rawScale of rawScales ?? []) {
    if (!Schema.is(scaleTypeSchema)(rawScale)) {
      continue;
    }

    const refs = new Set<string>();

    if (Schema.is(scaleDomainSchema)(rawScale.domain)) {
      if (rawScale.domain.data !== undefined) {
        refs.add(rawScale.domain.data);
      }

      for (const fieldRef of rawScale.domain.fields ?? []) {
        if (
          Schema.is(scaleDomainFieldRefSchema)(fieldRef) &&
          fieldRef.data !== undefined
        ) {
          refs.add(fieldRef.data);
        }
      }
    }

    result.set(rawScale.name, refs);
  }

  return result;
};
