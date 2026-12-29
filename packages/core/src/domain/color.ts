import Color from "colorjs.io";
import {
  differenceCiede2000,
  filterDeficiencyDeuter,
  filterDeficiencyProt,
  filterDeficiencyTrit,
  lrgb,
  parse,
} from "culori";
import type { Color as CuloriColor, Rgb } from "culori";

export interface ContrastMetrics {
  readonly apcaLc: number;
  readonly wcag21: number;
}

export interface PalettePairIssue {
  readonly colorA: string;
  readonly colorB: string;
  readonly deficiency: "deuteranopia" | "normal" | "protanopia" | "tritanopia";
  readonly deltaE2000: number;
}

// Upstream: culori multiplies gamma-encoded sRGB instead of linear RGB in filterDeficiency*, so pass lrgb channels through culori's Machado (2009) filters and restore lrgb mode. https://github.com/Evercoder/culori/blob/v4.0.2/src/deficiency.js
const simulateLinearCvd =
  (filter: (color: Rgb) => Rgb) => (color: CuloriColor) => {
    const linear = lrgb(color);
    const simulated = filter({ ...linear, mode: "rgb" });

    return { ...simulated, mode: "lrgb" as const };
  };

const DEFICIENCIES = [
  {
    filter: simulateLinearCvd(filterDeficiencyProt(1)),
    name: "protanopia" as const,
  },
  {
    filter: simulateLinearCvd(filterDeficiencyDeuter(1)),
    name: "deuteranopia" as const,
  },
  {
    filter: simulateLinearCvd(filterDeficiencyTrit(1)),
    name: "tritanopia" as const,
  },
];

const ciede2000 = differenceCiede2000();

const tryParseColor = (value: string) => {
  try {
    return new Color(value);
  } catch {
    return null;
  }
};

/** Returns the parsed alpha channel (`0..1`) of a CSS color string via `colorjs.io`, or `null` if unparsable. */
export const getColorAlpha = (value: string) => {
  const parsed = tryParseColor(value.trim());

  return parsed === null ? null : parsed.alpha;
};

/** Returns whether a CSS color string is empty, `"none"`, or has zero alpha according to `colorjs.io`. */
export const isTransparentColor = (value: string) => {
  const trimmed = value.trim();

  if (trimmed.length === 0 || trimmed === "none") {
    return true;
  }

  const alpha = getColorAlpha(trimmed);

  return alpha !== null && alpha <= 0;
};

const compositeOver = (foreground: Color, background: Color, opacity = 1) => {
  const effectiveAlpha = Math.min(1, Math.max(0, foreground.alpha * opacity));

  if (effectiveAlpha >= 1) {
    return foreground;
  }

  const opaqueFg = foreground.clone();
  opaqueFg.alpha = 1;

  return background.mix(opaqueFg, effectiveAlpha, { space: "srgb" });
};

/** Composites a bottom-to-top stack of CSS background colors onto white, returning an opaque CSS color or `null` if unparsable. */
export const compositeBackgroundColors = (layers: readonly string[]) => {
  let surface = new Color("#ffffff");

  for (const layer of layers) {
    const parsed = tryParseColor(layer);

    if (parsed === null) {
      return null;
    }

    surface = compositeOver(parsed, surface);
  }

  return surface.to("srgb").toString();
};

/** Computes WCAG 2.2 contrast ratio and advisory APCA lightness contrast with effective opacity compositing, or `null` if unparsable. */
export const measureContrast = (
  foreground: string,
  background: string,
  foregroundOpacity = 1
) => {
  const fg = tryParseColor(foreground);
  const bg = tryParseColor(background);

  if (fg === null || bg === null) {
    return null;
  }

  const opaqueBg = bg.alpha < 1 ? compositeOver(bg, new Color("#ffffff")) : bg;
  const effectiveFg = compositeOver(fg, opaqueBg, foregroundOpacity);

  return {
    apcaLc: Math.abs(opaqueBg.contrast(effectiveFg, "APCA")),
    wcag21: effectiveFg.contrast(opaqueBg, "WCAG21"),
  } satisfies ContrastMetrics;
};

/** Checks pairwise perceptual distance under normal vision and CVD simulations via native culori CIEDE2000. */
export const findIndistinguishablePalettePairs = (
  colors: readonly string[],
  minDeltaE2000 = 12
) => {
  const issues: PalettePairIssue[] = [];
  const parsed = colors.map((raw) => ({ parsed: parse(raw), raw }));

  for (let i = 0; i < parsed.length; i += 1) {
    const entryA = parsed[i];

    if (entryA?.parsed === undefined) {
      continue;
    }

    for (let j = i + 1; j < parsed.length; j += 1) {
      const entryB = parsed[j];

      if (entryB?.parsed === undefined) {
        continue;
      }

      const normalDelta = ciede2000(entryA.parsed, entryB.parsed);

      if (normalDelta < minDeltaE2000) {
        issues.push({
          colorA: entryA.raw,
          colorB: entryB.raw,
          deficiency: "normal",
          deltaE2000: normalDelta,
        });
      }

      for (const { filter, name } of DEFICIENCIES) {
        const delta = ciede2000(filter(entryA.parsed), filter(entryB.parsed));

        if (delta < minDeltaE2000) {
          issues.push({
            colorA: entryA.raw,
            colorB: entryB.raw,
            deficiency: name,
            deltaE2000: delta,
          });
        }
      }
    }
  }

  return issues;
};
