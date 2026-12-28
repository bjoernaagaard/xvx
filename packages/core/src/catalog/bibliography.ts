import { Result, Schema } from "effect";

import { decodeStrictResult } from "../schema/decode.ts";
import bibliographyJson from "./bibliography.csl.json" with { type: "json" };

const cslAuthorSchema = Schema.Union([
  Schema.Struct({ family: Schema.String, given: Schema.String }),
  Schema.Struct({ literal: Schema.String }),
]);

/** Effect Schema for a standard CSL-JSON bibliography entry. */
export const cslEntrySchema = Schema.Struct({
  author: Schema.Array(cslAuthorSchema),
  edition: Schema.optional(Schema.String),
  id: Schema.String,
  issued: Schema.Struct({
    "date-parts": Schema.Array(Schema.Array(Schema.Finite)),
  }),
  publisher: Schema.optional(Schema.String),
  title: Schema.String,
  type: Schema.Literals(["book", "report", "standard"]),
});

export type CslEntry = typeof cslEntrySchema.Type;

/** Strictly validated standard CSL-JSON bibliography entries cited by XVX rules. */
export const BIBLIOGRAPHY: readonly CslEntry[] = Result.getOrThrow(
  decodeStrictResult(
    "catalog.bibliography",
    Schema.Array(cslEntrySchema)
  )(bibliographyJson)
);

const formatAuthorName = (authors: CslEntry["author"], fallbackId: string) => {
  const [first] = authors;

  if (first === undefined) {
    return fallbackId;
  }

  if ("literal" in first) {
    return first.literal;
  }

  return authors.length > 1 ? `${first.family} et al.` : first.family;
};

const CITATION_LABELS = new Map(
  BIBLIOGRAPHY.map((entry) => {
    const authorName = formatAuthorName(entry.author, entry.id);
    const [dateParts] = entry.issued["date-parts"];
    const [year] = dateParts ?? [];

    return [
      entry.id,
      year === undefined ? authorName : `${authorName} (${year})`,
    ];
  })
);

/** Formats an author-year citation label for a CSL bibliography identifier. */
export const formatCitationLabel = (id: string) =>
  CITATION_LABELS.get(id) ?? id;
