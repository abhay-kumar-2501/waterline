/**
 * Waterline's design in one place. Tailwind, the charts and the 3D scene all read from here.
 *
 * The look comes from nautical charts, where every color has one job: buff is dry land, blue is water, and
 * magenta marks what the person at the helm needs. Here gold is money made, blue is money lost, and
 * magenta is always something you can change.
 */
export const color = {
  paper: "#ffffff",
  mist: "#f1f6fa",
  ink: "#0c2234",
  slate: "#4a6074",
  line: "#d3dee7",
  shoal: "#dbeaf5",
  water: "#58a0d6",
  deep: "#1f6cad",
  abyss: "#0b3558",
  shore: "#f8ecca",
  sand: "#dba535",
  dune: "#9c6806",
  buoy: "#b3106f",
  blush: "#fbeaf3",
} as const;

/** For telling things apart when nothing is won or lost: dark to light slate. Never used for good or bad. */
export const tone = ["#3e566b", "#5f788c", "#8398a9", "#a8b8c4"] as const;
/** Text that can be read on each of them. */
export const onTone = [color.paper, color.paper, color.ink, color.ink] as const;
/** Whatever is not the point of the picture. */
export const haze = "#e2e9ee";

export const font = "'Commissioner Variable', 'Segoe UI', system-ui, sans-serif";

/** Size, line height and tracking. Headings use the typeface's flared style, like names engraved on a chart. */
export const text = {
  tiny: ["13px", "18px"],
  small: ["15px", "22px"],
  body: ["18px", "30px"],
  lede: ["21px", "33px"],
  heading: ["22px", "30px"],
  title: ["33px", "40px"],
  display: ["54px", "58px"],
  "body-phone": ["17px", "28px"],
  "lede-phone": ["19px", "29px"],
  "title-phone": ["27px", "33px"],
  "display-phone": ["36px", "41px"],
} as const;

/** The logo is a load line, the mark on a ship's hull that shows how deep it may sit: a ring with a line through it. */
export const mark = { box: 28, radius: 8.6, thick: 2.6 } as const;
