/**
 * THE INSTAGRAM-STORY BACKGROUND — a subtle, premium mosaic, not a busy one.
 *
 * Built as one self-contained SVG with its own <pattern> fill, so it's a
 * single <img> tag wherever it's used: the live RewindPosterCard (the
 * browser renders it like any other image) and the downloadable card
 * (next/og's ImageResponse / Satori treats a data-URI <img> exactly like a
 * real image file — the repeat happens inside the SVG itself via <pattern>,
 * not via a CSS background-repeat Satori may or may not support, so this
 * works identically in both places).
 *
 * Low opacity, rotated, mixed shapes (dot / diamond / plus) — reads as
 * texture, not clutter, at the size a phone screen actually shows this.
 */
export function mosaicDataUri(accent: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920">
<defs>
<pattern id="mosaic" width="120" height="120" patternUnits="userSpaceOnUse" patternTransform="rotate(14)">
<circle cx="14" cy="14" r="3.2" fill="${accent}" fill-opacity="0.16" />
<circle cx="78" cy="52" r="2.1" fill="${accent}" fill-opacity="0.10" />
<circle cx="40" cy="92" r="2.6" fill="${accent}" fill-opacity="0.13" />
<rect x="92" y="14" width="9" height="9" fill="${accent}" fill-opacity="0.09" transform="rotate(45 96.5 18.5)" />
<path d="M18 70 l4 0 0 4 -4 0 Z M20 68 l0 8 M16 72 l8 0" stroke="${accent}" stroke-opacity="0.08" stroke-width="1.4" />
</pattern>
</defs>
<rect width="100%" height="100%" fill="url(#mosaic)" />
</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
