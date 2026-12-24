import { create } from "zustand";

/** Which client is open, and what was changed for each. It is kept apart from the tool, so that the website need not load that. */
interface Kept {
  open: string | null;
  work: Readonly<Record<string, { today: number; work: unknown }>>;
}
export const desk = create<Kept>()(() => ({ open: null, work: {} }));

/** Nothing from a reader's own file is ever written down. */
const isFile = (id: string | null) => id?.startsWith("file-") ?? false;
export function saveDesk(): Kept {
  const { open, work } = desk.getState();
  return { open: isFile(open) ? null : open, work: Object.fromEntries(Object.entries(work).filter(([id]) => !isFile(id))) };
}
export function restoreDesk(saved: unknown): void {
  const { open, work } = (saved ?? {}) as Partial<Kept>;
  if (work && typeof work === "object") desk.setState({ open: typeof open === "string" ? open : null, work });
}
