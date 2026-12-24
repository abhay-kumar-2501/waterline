/** Widths of the characters from space to tilde in the site's font, in hundredths of the text size, at the weight names are set in. */
const WIDTHS = [
  19, 25, 41, 69, 57, 92, 75, 22, 40, 40, 49, 59, 24, 42, 25, 45, 66, 44, 56, 58, 61, 58, 61, 54, 61, 61, 25, 25, 57, 57, 57, 44, 89, 71, 66, 68, 73, 60, 58, 73, 75, 30, 31, 69,
  58, 96, 75, 81, 64, 81, 68, 60, 64, 73, 70, 104, 70, 67, 68, 40, 45, 40, 62, 42, 60, 53, 59, 49, 58, 53, 40, 55, 58, 27, 27, 56, 27, 87, 58, 60, 59, 59, 41, 46, 42, 57, 53, 82,
  56, 54, 51, 43, 28, 43, 57,
];

/** How wide a piece of text is, in pixels, to decide what fits on a chart. */
export const textWidth = (text: string, size: number): number => ([...text].reduce((w, c) => w + (WIDTHS[c.charCodeAt(0) - 32] ?? 60), 0) * size) / 100;
