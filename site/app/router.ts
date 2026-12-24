import { useSyncExternalStore } from "react";

export const SECTIONS = [
  { id: "tax-losses", name: "Tax losses" },
  { id: "idle-cash", name: "Idle cash" },
  { id: "big-moves", name: "Big moves" },
  { id: "inside-the-funds", name: "Inside the funds" },
  { id: "privacy", name: "Privacy" },
] as const;

/** The pages of the tool, and the page of the website that explains each. */
export const TOOL = [
  { id: "tool", name: "Clients", how: "home" },
  { id: "tool-losses", name: "Losses", how: "tax-losses" },
  { id: "tool-cash", name: "Cash", how: "idle-cash" },
  { id: "tool-plan", name: "Plan", how: "big-moves" },
  { id: "tool-funds", name: "Funds", how: "inside-the-funds" },
] as const;

export type Section = (typeof SECTIONS)[number]["id"];
export type ToolPlace = (typeof TOOL)[number]["id"];
export type Place = Section | ToolPlace | "home";

export const isTool = (id: string): id is ToolPlace => TOOL.some((t) => t.id === id);
const isPlace = (id: string): id is Section | ToolPlace => isTool(id) || SECTIONS.some((s) => s.id === id);
const read = (): Place => {
  const id = window.location.hash.slice(1);
  return isPlace(id) ? id : "home";
};
/** Where the reader was on each page they left. A link leads to the top of its page, and going back leads there. */
const leftAt = new Map<Place, number>();
let current = read();
let clicked = -Infinity;
let startAt = 0;
document.addEventListener("click", (e) => (e.target as Element).closest?.("a[href^='#']") && (clicked = performance.now()), true);
window.addEventListener("hashchange", () => {
  leftAt.set(current, window.scrollY);
  current = read();
  startAt = performance.now() - clicked < 1000 ? 0 : (leftAt.get(current) ?? 0);
});
/** How far down the page on screen should start. */
export const whereToStart = () => startAt;

const watch = (changed: () => void) => {
  window.addEventListener("hashchange", changed);
  return () => window.removeEventListener("hashchange", changed);
};

/** Each page has its own link, such as #idle-cash. */
export const usePlace = (): Place => useSyncExternalStore(watch, read);
