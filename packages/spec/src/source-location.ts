import type { DiagnosticLocation } from "@xvx/core";
import { Predicate, Schema } from "effect";

type PathSegment = number | string;

export interface RangeLookup {
  readonly getRangeForJsonPath: (path: PathSegment[]) =>
    | {
        readonly start: {
          readonly character: number;
          readonly line: number;
        };
      }
    | undefined;
}

const CONCAT_TOKEN = /^concat_(?<index>\d+)(?:_(?<rest>.*))?$/u;
const LAYER_TOKEN = /^layer_(?<index>\d+)(?:_(?<rest>.*))?$/u;
const CHILD_TOKEN = /^child(?:_[^_]*)?(?:_(?<rest>.*))?$/u;
const REPEAT_CHILD_TOKEN = /^child__[^_]+(?:_[^_]+)*_(?<tail>marks|group)$/u;

const jsonArraySchema = Schema.Array(Schema.Json);
const jsonObjectSchema = Schema.Record(Schema.String, Schema.Json);

const readOwnProperty = (value: Schema.Json, key: PathSegment) => {
  if (Schema.is(jsonArraySchema)(value)) {
    const index = Predicate.isNumber(key) ? key : Number(key);

    return Number.isInteger(index) && index >= 0 && index < value.length
      ? (value[index] ?? null)
      : null;
  }

  if (Schema.is(jsonObjectSchema)(value)) {
    const prop = String(key);

    return Object.hasOwn(value, prop) ? (value[prop] ?? null) : null;
  }

  return null;
};

const hasOwnKey = (value: Schema.Json, key: PathSegment) => {
  if (Schema.is(jsonArraySchema)(value)) {
    const index = Predicate.isNumber(key) ? key : Number(key);

    return Number.isInteger(index) && index >= 0 && index < value.length;
  }

  return (
    Schema.is(jsonObjectSchema)(value) && Object.hasOwn(value, String(key))
  );
};

/** Returns whether every segment resolves to an own property or in-bounds index on `root`. */
export const pathExists = (
  root: Schema.Json,
  segments: readonly PathSegment[]
) => {
  let current: Schema.Json = root;

  for (const segment of segments) {
    if (!hasOwnKey(current, segment)) {
      return false;
    }

    const next = readOwnProperty(current, segment);

    if (next === null && segment !== segments.at(-1)) {
      return false;
    }

    current = next;
  }

  return true;
};

const findConcatKey = (node: Schema.Json) => {
  for (const key of ["hconcat", "vconcat", "concat"] as const) {
    if (Schema.is(jsonArraySchema)(readOwnProperty(node, key))) {
      return key;
    }
  }

  return null;
};

const stepConcat = (node: Schema.Json, rest: string) => {
  const match = CONCAT_TOKEN.exec(rest);
  const rawIndex = match?.groups?.["index"];

  if (rawIndex === undefined) {
    return null;
  }

  const key = findConcatKey(node);
  const index = Number(rawIndex);
  const list = key === null ? null : readOwnProperty(node, key);
  const next = list === null ? null : readOwnProperty(list, index);

  return key !== null && next !== null
    ? {
        next,
        rest: match?.groups?.["rest"] ?? "",
        segments: [key, index] as const,
      }
    : null;
};

const stepLayer = (node: Schema.Json, rest: string) => {
  const match = LAYER_TOKEN.exec(rest);
  const rawIndex = match?.groups?.["index"];

  if (rawIndex === undefined) {
    return null;
  }

  const index = Number(rawIndex);
  const layers = readOwnProperty(node, "layer");
  const next = layers === null ? null : readOwnProperty(layers, index);

  return next === null
    ? null
    : {
        next,
        rest: match?.groups?.["rest"] ?? "",
        segments: ["layer", index] as const,
      };
};

const stepChild = (node: Schema.Json, rest: string) => {
  const specChild = readOwnProperty(node, "spec");

  if (specChild === null || (rest !== "child" && !rest.startsWith("child_"))) {
    return null;
  }

  if (REPEAT_CHILD_TOKEN.test(`${rest}_marks`)) {
    return { next: specChild, rest: "", segments: ["spec"] as const };
  }

  const childMatch = CHILD_TOKEN.exec(rest);

  return {
    next: specChild,
    rest: childMatch?.groups?.["rest"] ?? "",
    segments: ["spec"] as const,
  };
};

/** Maps a compiled Vega-Lite mark or group name back to its view path in the source spec. */
export const resolveVegaLiteViewPath = (
  spec: Schema.Json,
  compiledName: string | undefined
) => {
  const path: PathSegment[] = [];

  if (compiledName === undefined || compiledName.length === 0) {
    return path;
  }

  let rest = compiledName.replace(/(?:_marks|_group|_cell)$/u, "");
  let node: Schema.Json = spec;

  while (rest.length > 0) {
    const stepped =
      stepConcat(node, rest) ?? stepLayer(node, rest) ?? stepChild(node, rest);

    if (stepped === null) {
      break;
    }

    const { next, rest: nextRest, segments } = stepped;
    path.push(...segments);
    node = next;
    rest = nextRest;
  }

  return path;
};

const ancestorViewPaths = (viewPath: readonly PathSegment[]) => {
  const prefixes: (readonly PathSegment[])[] = [viewPath];
  let current = [...viewPath];

  while (current.length > 0) {
    const last = current.at(-1);
    current = last === "spec" ? current.slice(0, -1) : current.slice(0, -2);
    prefixes.push(current);
  }

  return prefixes;
};

const buildLocation = (
  doc: RangeLookup,
  uri: string,
  segments: readonly PathSegment[] | null
) => {
  if (segments === null || segments.length === 0) {
    return { uri } satisfies DiagnosticLocation;
  }

  const range = doc.getRangeForJsonPath([...segments]);

  if (range === undefined) {
    return { path: segments.join("."), uri } satisfies DiagnosticLocation;
  }

  return {
    column: range.start.character + 1,
    line: range.start.line + 1,
    path: segments.join("."),
    uri,
  } satisfies DiagnosticLocation;
};

/** Resolves the first existing Vega-Lite source location across the target view and its ancestors. */
export const locateVegaLite = (
  doc: RangeLookup,
  spec: Schema.Json,
  uri: string,
  compiledName: string | undefined,
  candidates: readonly (readonly PathSegment[])[]
) => {
  const viewPath = resolveVegaLiteViewPath(spec, compiledName);

  for (const prefix of ancestorViewPaths(viewPath)) {
    for (const candidate of candidates) {
      const full = [...prefix, ...candidate];

      if (pathExists(spec, full)) {
        return buildLocation(doc, uri, full);
      }
    }
  }

  return buildLocation(
    doc,
    uri,
    viewPath.length > 0 && pathExists(spec, viewPath) ? viewPath : null
  );
};

/** Resolves the first existing raw Vega source location from candidate JSON paths. */
export const locateRawVega = (
  doc: RangeLookup,
  spec: Schema.Json,
  uri: string,
  candidates: readonly (readonly PathSegment[] | undefined)[]
) => {
  for (const candidate of candidates) {
    if (
      candidate !== undefined &&
      candidate.length > 0 &&
      pathExists(spec, candidate)
    ) {
      return buildLocation(doc, uri, candidate);
    }
  }

  return { uri } satisfies DiagnosticLocation;
};
