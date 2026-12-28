import { describe, expect, test } from "bun:test";

import {
  BIBLIOGRAPHY,
  filterDiagnosticsByProfile,
  formatRuleCitations,
  getRuleMetadata,
  RULE_CATALOG,
} from "../index.ts";

describe("rule catalog and CSL-JSON bibliography", () => {
  test("exports strictly validated unique bibliography entries", () => {
    expect(BIBLIOGRAPHY.length).toBeGreaterThanOrEqual(20);
    const ids = new Set(BIBLIOGRAPHY.map((entry) => entry.id));
    expect(ids.size).toBe(BIBLIOGRAPHY.length);
  });

  test("ensures every rule ID is unique and references valid bibliography entries", () => {
    const validIds = new Set(BIBLIOGRAPHY.map((entry) => entry.id));
    const seenRuleIds = new Set<string>();

    for (const rule of RULE_CATALOG) {
      expect(seenRuleIds.has(rule.id)).toBe(false);
      seenRuleIds.add(rule.id);
      expect(rule.sources.length).toBeGreaterThan(0);
      expect(formatRuleCitations(rule.id).length).toBeGreaterThan(0);

      for (const ref of rule.sources) {
        expect(validIds.has(ref.id)).toBe(true);
      }
    }
  });

  test("keeps uninspectable figures advisory in every profile", () => {
    expect(getRuleMetadata("render/uninspectable-figure")).toMatchObject({
      defaultSeverity: "note",
      domain: "layout",
      layer: "render",
      profiles: [
        "default",
        "analytical",
        "publication",
        "accessibility",
        "strict",
      ],
      strength: "advisory",
    });
  });

  test("filters contested and accessibility rules by profile", () => {
    const sample = [
      {
        citation: formatRuleCitations("multiples/consistent-facet-scales"),
        fix: "Share facet scales.",
        location: { uri: "a.json" },
        message: "Facet uses independent scales.",
        outcome: "failed" as const,
        ruleId: "multiples/consistent-facet-scales",
        severity: "warning" as const,
        why: "Independent facet scales hinder comparison.",
      },
      {
        citation: formatRuleCitations("a11y/svg-img-alt"),
        fix: "Add role and aria-label.",
        location: { uri: "a.html" },
        message: "SVG lacks accessible name.",
        outcome: "failed" as const,
        ruleId: "a11y/svg-img-alt",
        severity: "error" as const,
        why: "Assistive technology needs a name for figures.",
      },
    ];

    expect(filterDiagnosticsByProfile(sample, "default")).toHaveLength(1);
    expect(filterDiagnosticsByProfile(sample, "analytical")).toHaveLength(1);
    expect(filterDiagnosticsByProfile(sample, "strict")).toHaveLength(2);
    expect(getRuleMetadata("chart/bar-zero-baseline")?.strength).toBe("hard");
  });
});
