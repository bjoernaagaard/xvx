import { satteri } from "@astrojs/markdown-satteri";
import starlight from "@astrojs/starlight";
import mermaid from "astro-mermaid";
import { defineConfig } from "astro/config";
import starlightLinksValidator from "starlight-links-validator";
import starlightLlmsTxt from "starlight-llms-txt";

import { focusableTables } from "./src/focusable-tables.ts";

const OG_IMAGE = "https://bjoernaagaard.github.io/xvx/og-image.png";

export default defineConfig({
  base: "/xvx",
  integrations: [
    mermaid({
      autoTheme: true,
      enableLog: false,
      mermaidConfig: {
        flowchart: { htmlLabels: false },
        htmlLabels: false,
      },
    }),
    starlight({
      customCss: ["./src/styles/custom.css"],
      description:
        "Agent-first linter for data figures: Vega-Lite, raw Vega, Jupyter notebooks, HTML, SVG, and Playwright.",
      favicon: "/favicon.svg",
      head: [
        {
          attrs: { content: OG_IMAGE, property: "og:image" },
          tag: "meta",
        },
        {
          attrs: { content: "1280", property: "og:image:width" },
          tag: "meta",
        },
        {
          attrs: { content: "640", property: "og:image:height" },
          tag: "meta",
        },
        {
          attrs: {
            content:
              "XVX before and after bar chart baseline lint check showing a truncated axis fixed to zero.",
            property: "og:image:alt",
          },
          tag: "meta",
        },
        {
          attrs: { content: "summary_large_image", name: "twitter:card" },
          tag: "meta",
        },
      ],
      plugins: [starlightLinksValidator(), starlightLlmsTxt()],
      sidebar: [
        {
          items: [
            { label: "Install & Quickstart", slug: "start/install" },
            { label: "CLI, Batching & Stdin", slug: "start/cli" },
            {
              label: "Profiles, Outcomes & Exits",
              slug: "start/profiles-and-exit-codes",
            },
          ],
          label: "Start",
        },
        {
          items: [
            {
              label: "Playwright, Vitest & Storybook",
              slug: "integrations/playwright",
            },
            {
              label: "Jupyter Notebooks (.ipynb)",
              slug: "integrations/notebooks",
            },
            { label: "Python & R Pipelines", slug: "integrations/python-r" },
            {
              label: "Quarto & GitHub Code Scanning",
              slug: "integrations/quarto-ci",
            },
          ],
          label: "Integrations",
        },
        {
          items: [
            { label: "Rules Catalog (19 rules)", slug: "reference/rules" },
            { label: "axe-core WCAG Rules", slug: "reference/axe-rules" },
            {
              label: "Bibliography (21 sources)",
              slug: "reference/bibliography",
            },
            { label: "Diagnostic & SARIF Schema", slug: "reference/sarif" },
            { label: "Architecture", slug: "reference/architecture" },
          ],
          label: "Reference",
        },
        {
          items: [
            {
              label: "Offline & Trust Boundaries",
              slug: "security/trust-model",
            },
            { label: "Contributing", slug: "security/contributing" },
          ],
          label: "Security & Contributing",
        },
      ],
      social: [
        {
          href: "https://github.com/bjoernaagaard/xvx",
          icon: "github",
          label: "GitHub",
        },
      ],
      title: "XVX",
    }),
  ],
  markdown: {
    processor: satteri({ hastPlugins: [focusableTables] }),
  },
  site: "https://bjoernaagaard.github.io",
});
