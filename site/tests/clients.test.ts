import { describe, expect, it } from "vitest";
import { readText } from "../app/privacy/read-file.ts";
import { readStatement } from "../app/privacy/statement-file.ts";
import { parseCsv } from "../app/privacy/csv.ts";
import { fromFile, startFor } from "../app/tool/client.ts";
import { chancesOf, HOW_LISTED, rowsFor } from "../app/tool/chances.ts";
import { countedAccounts, warnings } from "../app/tool/reading.ts";
import { checks, saleOf } from "../app/tool/sale.ts";
import { SAMPLES } from "../app/tool/store.ts";
import { sampleClients } from "../app/data/samples.ts";
import { check } from "../app/engine/scan.ts";

const row = (name: string, ...[client, work]: Parameters<typeof chancesOf>) => rowsFor(client, work, chancesOf(client, work)).find((r) => r.name === name)!;

describe("the page about a client", () => {
  it("shows what the page about losses shows, whichever purchases are ticked", () => {
    const old = "4417-1111,Individual,NKE,100,14000,12/31/2021,3540";
    const recent = "4417-1111,Individual,NKE,40,2000,10/20/2026,1416";
    const file = fromFile(readText(["Holdings as of 10/30/2026", "Account Number,Account Name,Symbol,Quantity,Cost Basis,Date Acquired,Market Value", old, recent].join("\n")), "file-1", "Your file");
    for (const client of [file, ...SAMPLES]) {
      const work = startFor(client);
      for (const ticked of [work.ticked, work.ticked.slice(0, 1), []]) expect(chancesOf(client, { ...work, ticked }).sales).toEqual(saleOf(client, { ...work, ticked }));
    }
    const first = startFor(file);
    expect(row("Losses", file, { ...first, ticked: first.ticked.slice(0, 1) }).about).toContain("The wash-sale rule blocks $4,184 of the loss on that day.");
  });
  it("does not say that an account pays more when it pays the same", () => {
    const work = startFor(SAMPLES[0]);
    const about = (rate: number) => row("Cash", SAMPLES[0], { ...work, cash: { ...work.cash, amount: 100_00, rate } }).about;
    const same = Array.from({ length: 1000 }, (_, rate) => rate).filter((rate) => about(rate) === "The account pays as much as Treasury bills do.");
    expect(same.length).toBeGreaterThan(0);
    expect(about(same[0] - 1)).toContain("keeps this much more");
    expect(about(same.at(-1)! + 1)).toBe("The account pays more than Treasury bills do.");
  });
  it("says why the list and a client's own pages differ", () => {
    const apart = sampleClients().map((h, i) => Math.abs(check(h).saved - saleOf(SAMPLES[i], startFor(SAMPLES[i])).saved));
    expect(Math.max(...apart)).toBeGreaterThan(2_000_00);
    expect(HOW_LISTED).toContain("waits for the first day on which no recent purchase blocks it");
    expect(HOW_LISTED).not.toContain("slightly");
  });
  it("keeps the same interest in the list as on a client's own page", () => {
    for (const [i, h] of sampleClients().entries()) {
      const { interest, kept } = check(h);
      if (interest) expect([h.code, kept]).toEqual([h.code, chancesOf(SAMPLES[i], startFor(SAMPLES[i])).kept]);
    }
    expect(sampleClients().map(check).filter((f) => f.interest)).not.toHaveLength(0);
  });
  it("warns about files it cannot tell apart, once on each page", () => {
    const table = (line: string) => ({ rows: parseCsv(`Symbol,Quantity,Cost Basis,Date Acquired,Market Value\n${line}`) });
    const statement = readStatement([table("NKE,100,14000,12/31/2021,3540"), table("NKE,100,14000,12/31/2021,3540\nPFE,50,2500,03/31/2022,1430")]);
    const client = fromFile(statement, "file-1", "Your file");
    const work = startFor(client);
    // Every page shows these under its headline.
    expect(warnings(client)).toEqual([expect.stringContaining("may show the same account")]);
    expect(checks(client, work, saleOf(client, work)).map((c) => c.text).join(" ")).not.toContain("may show the same account");
    expect(countedAccounts(statement).map((a) => a.text)).toEqual(["Of no stated kind, so it counts as taxable, from an unknown day: one holding, $3,540 in all.", "Of no stated kind, so it counts as taxable, from an unknown day: two holdings, $4,970 in all."]);
  });
});
