import { color, mark } from "./design.ts";

const ABOUT =
  "Waterline shows how investments lose money without anyone noticing, and what to do about it. The website explains it with one example portfolio and seven years of real prices in 3D water: losses that cancel tax, cash that earns nothing, a move to a new mix of investments under a yearly tax limit, and companies hidden inside funds. The tool does the same work for a brokerage file or a sample client, and lists the trades to make. Files are read in the browser and never leave it.";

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
