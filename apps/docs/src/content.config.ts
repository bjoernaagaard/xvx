import { docsLoader } from "@astrojs/starlight/loaders";
import { docsSchema } from "@astrojs/starlight/schema";
import { defineCollection } from "astro/content/config";

interface DocsCollections {
  readonly docs: ReturnType<typeof defineCollection>;
}

/** Starlight documentation collection backed by stock docsLoader. */
export const collections: DocsCollections = {
  docs: defineCollection({ loader: docsLoader(), schema: docsSchema() }),
};
