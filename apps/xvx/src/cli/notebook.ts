import {
  decodeLenient,
  decodeLenientResult,
  formatRuleCitations,
  getRuleMetadata,
} from "@xvx/core";
import type { Diagnostic, DiagnosticLocation } from "@xvx/core";
import { Effect, Predicate, Result, Schema, Struct } from "effect";

import { InputError } from "./input.ts";

const MAX_CELLS = 10_000;
const MAX_FIGURE_OUTPUTS = 200;
const MAX_PAYLOAD_BYTES = 8 * 1024 * 1024;

// Upstream: Altair 6 saves "application/vnd.vegalite.v6.json" instead of the "+json" suffix. https://github.com/vega/altair/blob/v6.0.0/altair/vegalite/v6/display.py
const VEGA_LITE_MIME =
  /^application\/vnd\.vegalite\.v(?<major>\d+)(?:\.\d+)*[+.]json$/u;

const VEGA_MIME = /^application\/vnd\.vega\.v(?<major>\d+)(?:\.\d+)*[+.]json$/u;

const SVG_MIME = "image/svg+xml";
const HTML_MIME = "text/html";

/** One saved output, located by 0-based indices into `cells` and `cell.outputs`. */
export interface NotebookFigure {
  readonly cell: number;
  readonly format:
    | "html"
    | "malformed"
    | "raster"
    | "svg"
    | "vg.json"
    | "vl.json";
  readonly output: number;
  readonly value: unknown;
}

const envelopeSchema = Schema.fromJsonString(
  Schema.Struct({
    cells: Schema.optional(Schema.Array(Schema.Unknown)),
    nbformat: Schema.Finite,
  })
);

const mimeBundleSchema = Schema.Record(Schema.String, Schema.Unknown);

const outputSchema = Schema.Union([
  Schema.Struct({
    data: mimeBundleSchema,
    output_type: Schema.Literals(["display_data", "execute_result"]),
  }),
  Schema.Struct({ output_type: Schema.Literals(["error", "stream"]) }),
]);

const cellSchema = Schema.Union([
  Schema.Struct({
    cell_type: Schema.Literal("code"),
    outputs: Schema.Array(Schema.Unknown),
  }),
  Schema.Struct({ cell_type: Schema.Literals(["markdown", "raw"]) }),
]);

const decodeCell = decodeLenientResult("notebook.cell", cellSchema);
const decodeOutput = decodeLenientResult("notebook.output", outputSchema);

const invalidNotebook = (cause: unknown) =>
  new InputError({ cause, message: "Invalid Jupyter notebook." });

const findNewestMime = (mimeTypes: readonly string[], pattern: RegExp) => {
  let newest: string | null = null;
  let newestMajor = -1;

  for (const mime of mimeTypes) {
    const major = Number(pattern.exec(mime)?.groups?.["major"] ?? -1);

    if (major > newestMajor) {
      newest = mime;
      newestMajor = major;
    }
  }

  return newest;
};

const selectFigure = (data: typeof mimeBundleSchema.Type) => {
  const mimeTypes = Object.keys(data);
  const vegaLite = findNewestMime(mimeTypes, VEGA_LITE_MIME);

  if (vegaLite !== null) {
    return { format: "vl.json" as const, value: data[vegaLite] };
  }

  const vega = findNewestMime(mimeTypes, VEGA_MIME);

  if (vega !== null) {
    return { format: "vg.json" as const, value: data[vega] };
  }

  if (mimeTypes.includes(SVG_MIME)) {
    return { format: "svg" as const, value: data[SVG_MIME] };
  }

  if (mimeTypes.includes(HTML_MIME)) {
    return { format: "html" as const, value: data[HTML_MIME] };
  }

  return mimeTypes.some((mime) => mime.startsWith("image/"))
    ? { format: "raster" as const, value: null }
    : null;
};

const readOutput = (output: ReturnType<typeof decodeOutput>) => {
  if (Result.isFailure(output)) {
    return { format: "malformed" as const, value: null };
  }

  return "data" in output.success ? selectFigure(output.success.data) : null;
};

/** Selects one figure per saved output of an `nbformat` 4 notebook without executing any cell. A malformed output is kept as its own entry, so its neighbors can still be checked. */
export const readNotebookFigures = (content: string) =>
  Effect.gen(function* readFigures() {
    const { cells: rawCells, nbformat } = yield* decodeLenient(
      "notebook",
      envelopeSchema
    )(content).pipe(Effect.mapError(invalidNotebook));

    if (nbformat !== 4) {
      return yield* new InputError({
        message: "Unsupported Jupyter notebook format. Expected nbformat 4.",
      });
    }

    if (rawCells === undefined) {
      return yield* new InputError({
        message: "Invalid Jupyter notebook. Expected a cells array.",
      });
    }

    if (rawCells.length > MAX_CELLS) {
      return yield* new InputError({
        message: `Jupyter notebook exceeds the ${MAX_CELLS} cell limit.`,
      });
    }

    const figures: NotebookFigure[] = [];

    for (const [cellIndex, rawCell] of rawCells.entries()) {
      const cell = yield* Effect.fromResult(decodeCell(rawCell)).pipe(
        Effect.mapError(
          (cause) =>
            new InputError({
              cause,
              message: `Invalid Jupyter notebook cell ${cellIndex}.`,
            })
        )
      );

      const outputs = cell.cell_type === "code" ? cell.outputs : [];

      for (const [outputIndex, output] of outputs.entries()) {
        const figure = readOutput(decodeOutput(output));

        if (figure === null) {
          continue;
        }

        if (figures.length === MAX_FIGURE_OUTPUTS) {
          return yield* new InputError({
            message: `Jupyter notebook exceeds the ${MAX_FIGURE_OUTPUTS} figure output limit.`,
          });
        }

        figures.push({ ...figure, cell: cellIndex, output: outputIndex });
      }
    }

    return figures;
  });

const isJsonObject = (value: unknown): value is Schema.JsonObject =>
  Predicate.isObject(value) && !Array.isArray(value);

const textSchema = Schema.Union([Schema.String, Schema.Array(Schema.String)]);

const specSchema = Schema.Union([
  Schema.String,
  Schema.Array(Schema.String),
  Schema.declare(isJsonObject),
]);

const invalidPayload = () =>
  new InputError({ message: "Notebook output has an invalid MIME value." });

/** Normalizes a saved MIME value (string, line array or JSON object) to bounded source text. */
export const readFigurePayload = ({ format, value }: NotebookFigure) =>
  Effect.gen(function* readPayload() {
    const saved = yield* decodeLenient(
      "notebook.output",
      format === "svg" || format === "html" ? textSchema : specSchema
    )(value).pipe(Effect.mapError(invalidPayload));

    const payload = yield* Effect.try({
      catch: invalidPayload,
      try: () => {
        if (Predicate.isString(saved)) {
          return saved;
        }

        return isJsonObject(saved) ? JSON.stringify(saved) : saved.join("");
      },
    });

    if (Buffer.byteLength(payload) > MAX_PAYLOAD_BYTES) {
      return yield* new InputError({
        message: "Notebook output exceeds the 8 MiB limit.",
      });
    }

    return payload;
  });

/** Locates the saved output, dropping line and column within the extracted payload. */
export const atNotebookOutput =
  (location: DiagnosticLocation) => (item: Diagnostic) =>
    ({
      ...item,
      location: {
        ...Struct.omit(item.location, ["column", "line"]),
        ...location,
      },
    }) satisfies Diagnostic;

/** Reports an output that saved only pixels, so no engine can inspect its labels. */
export const reportRasterFigure = (uri: string) => {
  const ruleId = "render/uninspectable-figure";
  const meta = getRuleMetadata(ruleId);

  return {
    citation: formatRuleCitations(ruleId),
    fix:
      meta?.remediation ??
      "Export the figure as inline SVG with labels preserved as `<text>` elements.",
    location: { uri },
    message:
      "Notebook output is saved only as a raster image; its text layout could not be verified.",
    outcome: "cantTell",
    ruleId,
    severity: "note",
    why:
      meta?.expectation ??
      "Label checks need text and bounds exposed in the DOM.",
  } satisfies Diagnostic;
};
