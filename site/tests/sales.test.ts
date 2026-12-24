import { describe, expect, it } from "vitest";
import { day, isTradingDay, iso, longTermFrom, tradingDayFrom } from "../app/engine/dates.ts";
import { clearDay, sell, type Lot, type Purchase } from "../app/engine/lots.ts";

const lot = (bought: string, shares: number, cost: number, ticker = "M"): Lot => ({ id: `${ticker}-${bought}`, ticker, bought: day(bought), shares: shares * 1000, cost: cost * 100 });
const buy = (on: string, shares: number, ira = false, ticker = "M"): Purchase => ({ id: on, ticker, day: day(on), shares: shares * 1000, ira });

const worthNow = (lot: Lot, worth: number): Lot => ({ ...lot, worth });

describe("the 30-day rule, on the examples in Reg. 1.1091-1(h)", () => {
  it("blocks the whole loss when as many shares were bought", () => {
    const [s] = sell([worthNow(lot("1954-12-01", 100, 10_000), 9_000_00)], day("1955-01-03"), [buy("1954-12-15", 100)]);
    expect([s.gain, s.blocked, s.counts]).toEqual([-1_000_00, 1_000_00, 0]);
  });
  it("blocks share for share when fewer were bought", () => {
    const [s] = sell([worthNow(lot("1954-09-21", 100, 5_000), 4_000_00)], day("1955-01-03"), [buy("1954-12-21", 50), buy("1954-12-27", 25)]);
    expect([s.blocked, s.counts]).toEqual([750_00, -250_00]);
    expect(s.matches.map((m) => [m.purchase.id, m.shares, m.loss])).toEqual([["1954-12-21", 50_000, 500_00], ["1954-12-27", 25_000, 250_00]]);
  });
  it("uses the first shares bought when there are more than enough", () => {
    const days = ["1956-02-15", "1956-02-16", "1956-02-17", "1956-02-18"];
    const [s] = sell([worthNow(lot("1954-09-15", 100, 5_000), 4_000_00)], day("1956-02-01"), days.map((d) => buy(d, 50)));
    expect(s.matches.map((m) => m.purchase.id)).toEqual(days.slice(0, 2));
    expect(s.counts).toBe(0);
  });
});

describe("the edges of the rule", () => {
  const blocked = (sale: string, bought: string) => sell([worthNow(lot("2020-01-02", 10, 200), 100_00)], day(sale), [buy(bought, 10)])[0].blocked;
  it("counts 30 days on both sides, and not 31", () => {
    expect(blocked("2026-10-19", "2026-09-19")).toBe(100_00);
    expect(blocked("2026-10-19", "2026-09-18")).toBe(0);
    expect(blocked("2026-10-19", "2026-11-18")).toBe(100_00);
    expect(blocked("2026-10-19", "2026-11-19")).toBe(0);
  });
  it("leaves profits alone, and other companies", () => {
    expect(sell([worthNow(lot("2020-01-02", 10, 50), 100_00)], day("2026-10-19"), [buy("2026-10-19", 10)])[0].blocked).toBe(0);
    expect(sell([worthNow(lot("2020-01-02", 10, 200), 100_00)], day("2026-10-19"), [buy("2026-10-19", 10, false, "N")])[0].blocked).toBe(0);
  });
  it("treats two funds on the same index as one", () => {
    expect(sell([worthNow(lot("2020-01-02", 10, 200, "SPY"), 100_00)], day("2026-10-19"), [buy("2026-10-19", 10, true, "VOO")])[0].blocked).toBe(100_00);
  });
  it("waits for every block to clear, and for the market to open", () => {
    // 31 days after September 18 is Monday, October 19.
    expect(iso(clearDay("M", day("2026-09-30"), [buy("2026-09-18", 1), buy("2026-09-04", 1)]))).toBe("2026-10-19");
    // Dividends that keep buying push the date along.
    expect(iso(clearDay("M", day("2026-09-30"), ["2026-09-04", "2026-10-06", "2026-11-05", "2026-12-04"].map((d) => buy(d, 1))))).toBe("2027-01-04");
    expect(iso(clearDay("M", day("2026-09-30"), []))).toBe("2026-09-30");
  });
});

describe("the calendar", () => {
  it("makes a purchase long-term a year and a day later", () => {
    const from = (d: string) => iso(longTermFrom(day(d)));
    expect(["2025-09-30", "2024-02-28", "2024-02-29", "2023-02-28", "2025-12-31"].map(from)).toEqual(["2026-10-01", "2025-03-01", "2025-03-01", "2024-03-01", "2027-01-01"]);
  });
  it("knows when the New York Stock Exchange is closed", () => {
    const closed = "2026-01-01 2026-01-19 2026-02-16 2026-04-03 2026-05-25 2026-06-19 2026-07-03 2026-09-07 2026-11-26 2026-12-25 2027-03-26 2027-06-18 2027-07-05 2027-12-24 2025-01-09";
    for (const d of closed.split(" ")) expect([d, isTradingDay(day(d))]).toEqual([d, false]);
    // New Year's Day 2028 is a Saturday, and the Friday before stays open.
    for (const d of ["2027-12-31", "2026-11-27", "2020-06-19"]) expect([d, isTradingDay(day(d))]).toEqual([d, true]);
    expect(iso(tradingDayFrom(day("2027-01-01")))).toBe("2027-01-04");
  });
});
