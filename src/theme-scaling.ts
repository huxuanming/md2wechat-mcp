import { THEMES } from "./theme-registry.js";
import type { FontSizePreset, Theme, ThemeHighlights } from "./theme-registry.js";

const FONT_SIZE_FACTORS: Record<FontSizePreset, number> = {
  small: 0.9,
  medium: 1,
  large: 1.1
};

function formatScaledNumber(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded).replace(/\.?0+$/u, "");
}

const MINIMUM_FONT_SIZES_PX: Partial<Record<keyof Theme, number>> = {
  article: 14,
  h1: 22,
  h2: 14,
  h3: 13,
  p: 14,
  li: 14,
  blockquote: 14,
  code_inline: 12,
  pre: 12,
  th: 12,
  td: 12
};

function scaleFontSizeInStyle(style: string, factor: number, minimumPx = 0): string {
  return style.replace(/font-size:\s*([0-9]*\.?[0-9]+)(px|em|rem)/giu, (_match, numText: string, unit: string) => {
    const num = Number(numText);
    if (!Number.isFinite(num)) {
      return `font-size: ${numText}${unit}`;
    }
    const scaled = unit.toLowerCase() === "px" ? Math.max(num * factor, minimumPx) : num * factor;
    return `font-size: ${formatScaledNumber(scaled)}${unit}`;
  });
}

function scalePixelLengths(value: string, factor: number): string {
  return value.replace(/([0-9]*\.?[0-9]+)px/giu, (_match, numText: string) => {
    const num = Number(numText);
    return Number.isFinite(num) ? `${formatScaledNumber(num * factor)}px` : `${numText}px`;
  });
}

function scaleListTokenStyle(style: string, factor: number): string {
  const withScaledFont = scaleFontSizeInStyle(style, factor);
  return withScaledFont.replace(
    /(min-width|width|height|line-height|padding(?:-(?:top|right|bottom|left))?|border-radius|margin-right):\s*([^;]+);/giu,
    (_match, property: string, value: string) => `${property}: ${scalePixelLengths(value, factor)};`
  );
}

export function resolveTheme(themeName: string, fontSizePreset: FontSizePreset = "medium"): Theme {
  const base = THEMES[themeName] ?? THEMES.default;
  const factor = FONT_SIZE_FACTORS[fontSizePreset] ?? 1;

  const scaledStyles = Object.fromEntries(
    Object.entries(base).map(([key, value]) => {
      const minimumPx = MINIMUM_FONT_SIZES_PX[key as keyof Theme] ?? 0;
      return [key, typeof value === "string" ? scaleFontSizeInStyle(value, factor, minimumPx) : value];
    })
  ) as unknown as Theme;

  scaledStyles.highlights = Object.fromEntries(
    Object.entries(base.highlights).map(([key, value]) => [key, scaleFontSizeInStyle(value, factor)])
  ) as ThemeHighlights;
  scaledStyles.list_style = {
    ...base.list_style,
    num_container: scaleListTokenStyle(base.list_style.num_container, factor),
    bullet_container: scaleListTokenStyle(base.list_style.bullet_container, factor)
  };
  return scaledStyles;
}
