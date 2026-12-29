import { describe, expect, test } from "bun:test";

import { Schema } from "effect";

import {
  decodeStrictResult,
  findIndistinguishablePalettePairs,
  findLabelOverlaps,
  measureContrast,
  toSarifLog,
} from "../index.ts";

const encodeUri = (uri: string) =>
  toSarifLog(
    [
      {
        citation: "Wilke (2019), Ch. 17",
        fix: "Start the axis at zero.",
        location: { uri },
        message: "Bar chart baseline excludes zero.",
        outcome: "failed",
        ruleId: "chart/bar-zero-baseline",
        severity: "error",
        why: "Bars encode magnitude by length from a baseline.",
      },
    ],
    "0.1.0"
  ).runs[0]?.results?.[0]?.locations?.[0]?.physicalLocation?.artifactLocation
    ?.uri;

describe("core perceptual, geometric, schema, and SARIF checks", () => {
  test("measures WCAG 2.2 and APCA contrast with alpha compositing and handles invalid colors", () => {
    const high = measureContrast("#111111", "#ffffff");
    const low = measureContrast("#cccccc", "#ffffff");
    const translucent = measureContrast("rgba(0, 0, 0, 0.1)", "#ffffff");
    const invalid = measureContrast("url(#gradient)", "#ffffff");

    expect(high).not.toBeNull();
    expect(low).not.toBeNull();
    expect(translucent).not.toBeNull();
    expect(invalid).toBeNull();
    expect(high?.wcag21).toBeGreaterThan(15);
    expect(low?.wcag21).toBeLessThan(2);
    expect(translucent?.wcag21).toBeLessThan(1.5);
    expect(high?.apcaLc).toBeGreaterThan(low?.apcaLc ?? 0);
  });

  test("flags red-green confusion and linear-light CVD collisions while passing Okabe-Ito and ignoring invalid tokens", () => {
    const redGreen = findIndistinguishablePalettePairs(["#cc3311", "#228833"]);
    expect(redGreen.some((item) => item.deficiency === "deuteranopia")).toBe(
      true
    );

    const linearMissed = findIndistinguishablePalettePairs([
      "#609060",
      "#c03060",
    ]);

    expect(
      linearMissed.some(
        (item) =>
          item.deficiency === "deuteranopia" &&
          item.deltaE2000 > 6.5 &&
          item.deltaE2000 < 6.7
      )
    ).toBe(true);

    const linearDistinct = findIndistinguishablePalettePairs([
      "#303060",
      "#c03060",
    ]);

    expect(linearDistinct).toHaveLength(0);

    const okabeIto = findIndistinguishablePalettePairs(["#0072b2", "#e69f00"]);
    expect(okabeIto).toHaveLength(0);

    const withInvalid = findIndistinguishablePalettePairs([
      "not-a-color",
      "#0072b2",
    ]);

    expect(withInvalid).toHaveLength(0);
  });

  test("detects overlapping label boxes via rbush", () => {
    const overlaps = findLabelOverlaps([
      { id: "a", maxX: 60, maxY: 20, minX: 0, minY: 0, text: "2024" },
      { id: "b", maxX: 90, maxY: 20, minX: 40, minY: 0, text: "2025" },
      { id: "c", maxX: 200, maxY: 20, minX: 120, minY: 0, text: "2026" },
    ]);

    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]?.overlapArea).toBe(400);
  });

  test("redacts rejected values in SchemaDecodeError messages", () => {
    const decoded = decodeStrictResult(
      "test.secret",
      Schema.Struct({ count: Schema.Finite })
    )({ count: "SUPER_SECRET_VALUE" });

    expect(decoded._tag).toBe("Failure");

    const errorMessage =
      decoded._tag === "Failure" ? decoded.failure.message : "";

    expect(errorMessage).toContain("count");
    expect(errorMessage).not.toContain("SUPER_SECRET_VALUE");
  });

  test("serializes failed as kind=fail and cantTell as kind=review, level=none in SARIF 2.1.0", () => {
    const log = toSarifLog(
      [
        {
          citation: "Wilke (2019), Ch. 17",
          fix: "Set scale.zero to true or use a dot plot.",
          location: { line: 4, path: "encoding.y.scale.domain", uri: "a.json" },
          message: "Bar chart baseline excludes zero.",
          outcome: "failed",
          ruleId: "chart/bar-zero-baseline",
          severity: "error",
          why: "Bars encode magnitude by length from a baseline.",
        },
        {
          citation: "Slocum et al. (2023), Ch. 15",
          fix: "Normalize counts by area or population.",
          location: { uri: "a.json" },
          message: "Cannot confirm choropleth denominator.",
          outcome: "cantTell",
          ruleId: "map/choropleth-normalized",
          severity: "note",
          why: "Choropleths of raw totals mislead by polygon area.",
        },
      ],
      "0.1.0"
    );

    const results = log.runs[0]?.results ?? [];
    expect(log.version).toBe("2.1.0");
    expect(results).toHaveLength(2);
    expect(results[0]?.kind).toBe("fail");
    expect(results[0]?.level).toBe("error");
    expect(results[1]?.kind).toBe("review");
    expect(results[1]?.level).toBe("none");
    expect(log.runs[0]?.invocations).toBeUndefined();

    const failedLog = toSarifLog([], "0.1.0", [
      "missing.svg: Could not read figure input.",
    ]);

    expect(failedLog.runs[0]?.invocations).toEqual([
      {
        executionSuccessful: false,
        toolExecutionNotifications: [
          {
            level: "error",
            message: { text: "missing.svg: Could not read figure input." },
          },
        ],
      },
    ]);
  });

  test("keeps notebook cell fragments verbatim while encoding the artifact path", () => {
    expect(encodeUri("chart.ipynb#cell=2&output=0")).toBe(
      "chart.ipynb#cell=2&output=0"
    );
    expect(encodeUri("my dir/chart#1.ipynb#cell=12&output=3")).toBe(
      "my%20dir/chart%231.ipynb#cell=12&output=3"
    );
    expect(encodeUri("a#cell=1&output=2/b c.svg")).toBe(
      "a%23cell%3D1%26output%3D2/b%20c.svg"
    );
    expect(encodeUri("a.ipynb#cell=x&output=2")).toBe(
      "a.ipynb%23cell%3Dx%26output%3D2"
    );
    expect(encodeUri("a.ipynb#cell=0&output=0#cell=1&output=2")).toBe(
      "a.ipynb%23cell%3D0%26output%3D0#cell=1&output=2"
    );
    expect(encodeUri("draft#cell=0&output=5")).toBe(
      "draft%23cell%3D0%26output%3D5"
    );
  });
});
