/** Verbatim CLI diagnostic outputs verified against live `xvx check` runs in `docs.test.ts`. */
export const CLI_DIAGNOSTICS = {
  barFail: [
    "[ERROR/failed] chart/bar-zero-baseline (bar-fail.vl.json:12)",
    "  Magnitude bar chart y-axis domain [34, 42] excludes zero.",
    "  Why: The evaluated quantitative scale domain includes zero so bar lengths remain proportional to magnitude.",
    "  Fix: Include 0 in the y-axis scale (remove zero: false or widen domain), or switch to a dot plot (point mark) if small differences around a high baseline are the focus.",
    "  Ref: Wilke (2019), Ch. 17; Few (2012), Ch. 9; Knaflic (2015), Ch. 2",
  ].join("\n"),
  contrastFail: [
    "[ERROR/failed] perception/svg-text-contrast (text)",
    '  SVG text "Quarterly revenue: 42M" has 1.36:1 contrast (minimum 4.5:1, APCA Lc 17.6).',
    "  Why: Text meets WCAG 2.2 minimum contrast (4.5:1 normal text; 3:1 large text >= 24px or >= 18.66px bold).",
    "  Fix: Darken or lighten the SVG text fill (rgb(221, 221, 221)) against background (rgb(100% 100% 100%)) to reach at least 4.5:1 WCAG contrast.",
    "  Ref: Ware (2021), Ch. 3; W3C (2023), SC 1.4.3; Elavsky (2022), Perceivable",
  ].join("\n"),
  facetsFail: [
    "[WARNING/failed] multiples/consistent-facet-scales (facets-fail.vl.json:16)",
    "  Faceted or repeated small multiples use independent y-axis scaling.",
    "  Why: Small multiples share aligned quantitative axes unless differing units are explicitly communicated.",
    '  Fix: Use shared facet scales (`resolve: { scale: { x: "shared", y: "shared" } }`) so magnitudes and slopes can be compared across panels without mental rescaling.',
    "  Ref: Tufte (1990), Ch. 4; Tufte (2001), Ch. 8; Cleveland (1994), Ch. 3; Wilke (2019), Ch. 21",
  ].join("\n"),
} as const;
