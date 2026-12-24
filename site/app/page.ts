import { color, mark } from "./design.ts";

const ABOUT =
  "Waterline is an interactive website about the money a family's investments lose without anyone noticing: tax they could cancel, interest they never got, and one company hidden in several funds. Drag through seven years of real prices in 3D water, sell losses safely past the wash-sale rule, plan a move to a new portfolio under a yearly tax limit, compare funds, and take the names out of a brokerage statement. White like a nautical chart, with gold above the water and blue below. Also known as a tax-loss harvesting and wealth planning explainer.";

/** The logo again, for the browser's tab. The ring is filled so that it shows up on a dark tab too. */
const middle = mark.box / 2;
const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${mark.box} ${mark.box}" stroke="${color.ink}" stroke-width="${mark.thick}"><circle cx="${middle}" cy="${middle}" r="${mark.radius}" fill="${color.paper}"/><path d="M1 ${middle}h${mark.box - 2}"/></svg>`;

/** The document every page of the site loads into. */
export const page = ({ scripts, styles }: { scripts: string[]; styles: string[] }) =>
  [
    "<!doctype html>",
    `<html lang="en" style="background:${color.paper}">`,
    "<head>",
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    "<title>Waterline</title>",
    `<meta name="claude:search" content="${ABOUT}">`,
    `<meta name="description" content="${ABOUT}">`,
    `<meta name="theme-color" content="${color.paper}">`,
    `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(icon)}">`,
    ...styles.map((href) => `<link rel="stylesheet" href="${href}">`),
    ...scripts.map((src) => `<script type="module" src="${src}"></script>`),
    "</head>",
    `<body><div id="root"></div><noscript>Waterline works everything out in your browser, so it needs JavaScript to be switched on.</noscript></body>`,
    "</html>",
  ].join("\n");
