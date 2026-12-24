import { isEqual } from "es-toolkit";
import { create } from "zustand";
import { shape } from "../choices.ts";
import { sampleClients } from "../data/samples.ts";
import { TODAY } from "../engine/market.ts";
import type { Return } from "../engine/tax.ts";
import type { Statement } from "../privacy/statement-file.ts";
import { fromFile, fromSample, startFor, type Client, type Work } from "./client.ts";
import { desk } from "./desk.ts";

export const SAMPLES: readonly Client[] = sampleClients().map(fromSample);
const example = SAMPLES.find((c) => c.from === "example")!;

/** Portfolios read from a file. They are kept in this tab's memory only, and are gone when it closes. */
const useFiles = create<{ files: readonly Client[] }>()(() => ({ files: [] }));

export const openClient = (id: string) => desk.setState({ open: id });
export function addFile(statement: Statement): void {
  const { files } = useFiles.getState();
  const number = files.length + 1;
  // A file's name can hold a client's name, so it is not used.
  const client = fromFile(statement, `file-${number}`, number > 1 ? `Your file ${number}` : "Your file");
  useFiles.setState({ files: [...files, client] });
  openClient(client.id);
}

/** What the tool starts from for each client, worked out once. */
const starts = new Map<Client, Work>();
function startOf(client: Client): Work {
  if (!starts.has(client)) starts.set(client, startFor(client));
  return starts.get(client)!;
}

export interface Desk {
  client: Client;
  work: Work;
  set: (part: Partial<Work>) => void;
  setYear: (part: Partial<Return>) => void;
  /** Puts back what the client started with. Undefined when nothing was changed. */
  reset?: () => void;
  files: readonly Client[];
}

/** The open client, and what was decided for them so far. */
export function useDesk(): Desk {
  const { open, work: kept } = desk();
  const { files } = useFiles();
  const client = [...files, ...SAMPLES].find((c) => c.id === open) ?? example;
  const start = startOf(client);
  // What an older version of the page kept is only used when it still means the same.
  const known = kept[client.id]?.today === TODAY && shape(kept[client.id].work) === shape(start) ? (kept[client.id].work as Work) : undefined;
  const work = known ?? start;
  const set = (part: Partial<Work>) => desk.setState((s) => ({ work: { ...s.work, [client.id]: { today: TODAY, work: { ...work, ...part } } } }));
  return {
    client,
    work,
    set,
    setYear: (part) => set({ year: { ...work.year, ...part } }),
    reset: known && !isEqual(known, start) ? () => desk.setState((s) => ({ work: Object.fromEntries(Object.entries(s.work).filter(([id]) => id !== client.id)) })) : undefined,
    files,
  };
}
