/** Scrolls something up to where reading starts, at once for people who prefer no movement. */
export const bringUp = (what: Element | null | undefined) =>
  what?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
