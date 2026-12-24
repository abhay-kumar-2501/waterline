import { describe, expect, it } from "vitest";
import funds from "../app/data/funds.json" with { type: "json" };
import { findPrivate } from "../app/privacy/redact.ts";

/** What a reader would see: every private detail gives way to a word for what it was. */
const cleaned = (text: string): string => {
  let out = "";
  let at = 0;
  for (const s of findPrivate(text)) {
    out += `${text.slice(at, s.start)}[${s.is}]`;
    at = s.end;
  }
  return out + text.slice(at);
};

describe("notes as people write them", () => {
  it.each([
    ["Call 860-555-0199, please.", "Call [phone number], please."],
    ["Client born 3/4/1961 lives at 1480 Birchwood Lane, Naperville, IL 60540.", "Client born [date of birth] lives at [street address], [place]."],
    ["My name is Tobias Okonkwo-Reyes and my SSN is 123 45 6789.", "My name is [name] and my SSN is [Social Security number]."],
    ["hi this is sarah jones my number is 5550142 and i live at 12 oak street", "hi this is [name] my number is [phone number] and i live at [street address]"],
    ["Eleanor's daughter Maya starts at Stanford University, they need $62,000 by August 1.", "[name]'s daughter [name] starts at [place], they need $62,000 by August 1."],
    ["Mrs O’Brien-Smith (DOB 7/19/48) moved from Austin, Texas to 9 Elm Ct., Apt 2, Portland, ME 04101.", "Mrs [name] (DOB [date of birth]) moved from [place] to [street address], [place]."],
    ["José García and Zoë Müller want to buy Berkshire Hathaway.", "[name] and [name] want to buy Berkshire Hathaway."],
    ["My password is Tr0ub4dor&3 and the PIN is 4821.", "My password is [password] and the PIN is [password]."],
    ["Her husband Will retires in March and the Okafors want to move out of cash.", "Her husband [name] retires in March and the [name] want to move out of cash."],
    ["He was born in Chicago in 1958 and lives in California.", "He was born in [place] in [date of birth] and lives in California."],
    ["Please call Priya on +44 20 7946 0958.", "Please call [name] on [phone number]."],
    ["Best regards,\nTobias", "Best regards,\n[name]"],
    ["Whitcombe, Eleanor\t4417-8823\t$12.00", "[name]\t[account number]\t$12.00"],
    ["My 403b is number 88-20417.", "My 403b is number [account number]."],
    ["Account ending 8823, tax ID 12-3456789, passport no. 512345678.", "Account ending [account number], tax ID [tax ID], passport no. [ID number]."],
  ])("%s", (text, expected) => expect(cleaned(text)).toBe(expected));

  it("can be beaten, as the page says", () => {
    expect(cleaned("the blue house by the harbor, ask for wenonah")).toBe("the blue house by the harbor, ask for wenonah");
  });
});

/** A sequence of numbers that looks random and is the same in every run. */
const dice = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

describe("ten thousand made-up notes", () => {
  const roll = dice(7);
  const one = <T,>(from: readonly T[]): T => from[Math.floor(roll() * from.length)];
  const digits = (n: number) => Array.from({ length: n }, (_, i) => Math.floor(roll() * (i ? 10 : 9)) + (i ? 0 : 1)).join("");
  const between = (a: number, b: number) => a + Math.floor(roll() * (b - a + 1));
  const surname = () => one(["Abernathy", "Brightwater", "Castellanos", "D’Amico", "Eberhardt", "Fitzgerald", "Goldstein", "Hollingsworth", "Iyer", "Jankowski", "Kowalczyk", "Lindqvist", "McAllister", "Nakamura", "O'Rourke", "Pemberton", "Quigley", "Rasmussen", "Szymanski", "Thackeray", "Underhill", "Vasquez", "Whitcombe", "Xu", "Yarborough", "Zielinski"]);
  const unusual = () => one(["Wenonah", "Thaddeus", "Ottoline", "Caspian", "Isolde", "Bartholomew", "Seraphina", "Leopold", "Marigold", "Evander", "Oluwaseun", "Xochitl", "Tiberius", "Saoirse"]);
  const usual = () => one(["Eleanor", "Harold", "Priya", "Marcus", "Denise", "Miguel", "Fatima", "Wei", "Sarah", "Tyler", "Olga", "Kwame"]);
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const street = () => `${between(1, 19_999)} ${one(["", "", "N. ", "South "])}${one(["Lantern", "Birchwood", "Elm", "Harbor View", "Old Mill", "Martin Luther King", "42nd"])} ${one(["Street", "St.", "Avenue", "Ave", "Road", "Lane", "Ln.", "Drive", "Dr.", "Court", "Blvd.", "Way", "Parkway"])}`;
  const town = () => one(["Naperville, IL", "Marlow Bay, TX", "St. Paul, MN", "New Haven, Connecticut", "Fort Wayne, IN", "Lake Forest, IL"]);

  const hidden: Record<string, [() => string, string[]]> = {
    phone: [
      () => {
        const [a, b, c] = [between(201, 989), between(200, 999), digits(4)];
        return one([`${a}-${b}-${c}`, `(${a}) ${b}-${c}`, `${a}.${b}.${c}`, `${a} ${b} ${c}`, `+1 ${a}-${b}-${c}`, `(${a})${b}-${c}`, `${a}${b}${c}`, `${a}–${b}–${c}`]);
      },
      ["Call *", "Phone: *", "Home,*,work", "* is the best number", "Text * after five", "fax (*)"],
    ],
    "Social Security number": [() => one([`${digits(3)}-${digits(2)}-${digits(4)}`, `${digits(3)} ${digits(2)} ${digits(4)}`, digits(9)]), ["SSN *", "Social Security number: *", "Her social is *"]],
    email: [() => `${one(["ann.lee", "k_ito", "j+tax", "owen99"])}@${one(["example.com", "mail.example.org", "example.co.uk"])}`, ["Write to *", "email:*", "<*>", "* is the address"]],
    card: [
      () => {
        const head = `4${digits(14)}`;
        const last = [...Array(10).keys()].find((d) => [...`${head}${d}`].reverse().reduce((s, c, i) => s + (i % 2 ? (+c * 2 > 9 ? +c * 2 - 9 : +c * 2) : +c), 0) % 10 === 0);
        return `${head}${last}`.replace(/(.{4})(?=.)/g, `$1${one(["", " ", "-"])}`);
      },
      ["Card *", "charge it to *", "Visa:*"],
    ],
    account: [() => one([`${digits(4)}-${digits(4)}`, digits(8), `Z${digits(8)}`, `${digits(3)}-${digits(6)}`]), ["Account *", "acct #*", "the account number is *"]],
    birth: [
      () => {
        const [y, m, d] = [between(1931, 2012), between(1, 12), between(1, 28)];
        return one([`${m}/${d}/${y}`, `${months[m - 1]} ${d}, ${y}`, `${d} ${months[m - 1]} ${y}`, `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`, `${months[m - 1].slice(0, 3)} ${d}, ${y}`]);
      },
      ["Born *", "DOB: *", "date of birth *", "Her birthday is on *", "client born * and retired"],
    ],
    address: [() => `${street()}${one(["", ", Apt 4B", " #3", ", Suite 200"])}, ${town()} ${digits(5)}`, ["She lives at *", "Send the forms to *", "Address: *", "*"]],
    street: [street, ["They live at *", "Mail it to *", "*"]],
    name: [() => `${one([usual, unusual])()} ${one(["", "", "T. "])}${surname()}`, ["My name is *", "This is *", "Client: *", "Prepared for: *", "his wife, *", "I spoke with * today", "Dear Ms. *", "Trustee: *"]],
    "first name": [() => one([usual, unusual])(), ["Hi *", "Dear *", "my son *", "Our daughter * starts college", "a friend named *", "Call me *"]],
    "usual name": [() => `${usual()} ${surname()}`, ["*", "Ask *", "Lunch, *, and golf", "* is out of town"]],
    password: [() => one([`harbor${digits(3)}`, `x${digits(2)}!Qz${digits(2)}`, digits(6)]), ["The password is *", "Passcode: *", "PIN: *"]],
  };
  const before = ["", "Hello. ", "Sold 240 shares of Nike for $8,496.00. ", "Q3 review, 9/30/2026: ", "FYI - ", "ok... ", "\n", "Note 3) "];
  const after = ["", ".", ",", ", please.", "!", "?", ";", ":", ")", " - thanks", "...", "\n", ". Buy 1,500 shares.", ", then sell 42.", "/", " and the $4,100.00 stays.", "\nThank you"];

  it("give nothing away and lose nothing else", () => {
    const wrong: string[] = [];
    for (let i = 0; i < 10_000; i++) {
      const [make, lines] = hidden[one(Object.keys(hidden))];
      const secret = make();
      const [lead, rest] = one(lines).split("*");
      const [start, end] = [one(before) + lead, rest + one(after)];
      const text = start + secret + end;
      const spans = findPrivate(text);
      const covered = (p: number) => spans.some((s) => p >= s.start && p < s.end);
      const given = [...secret].some((c, k) => /[A-Za-z0-9]/.test(c) && !covered(start.length + k));
      const lost = [...text].some((c, p) => /[A-Za-z0-9$]/.test(c) && (p < start.length || p >= start.length + secret.length) && covered(p));
      if (given || lost) wrong.push(`${given ? "given away" : "lost"}: ${cleaned(text)}   (${text})`);
    }
    expect(wrong).toEqual([]);
  });
});

describe("ordinary words stay", () => {
  it.each([
    "Sold 500 shares of Lockheed Martin at $472.10 on 3/14/2026, long-term gain of $41,220.55.",
    "Charles Schwab transferred the account to Morgan Stanley in 2024; Goldman Sachs declined.",
    "Tax years 2025-2026 are open. The IRS published Rev. Proc. 2025-32 in October 2025.",
    "In April Lockheed rose 4%, and in May Caterpillar fell 12.5% on volume of 1,250,000.",
    "CUSIP 037833100 is Apple. Don't sell before Jan. 5, 2027.",
    "Total return 2020 2021 2022 2023: 18.4 28.7 -18.1 26.3",
    "Dear client, your statement is ready. Thanks, talk soon.",
    "Digital Realty Trust and Camden Property Trust pay as REITs. Northern Trust is the custodian.",
    "Options: SPY 01/15/2027 500.00 C, 10 contracts at $12.40.",
    "They live in Texas, which has no income tax. Social Security 2026 rises 2.8%.",
    "Will Apple split again? Grant the power of attorney by Monday. Mark the lot as sold.",
  ])("%s", (text) => expect(cleaned(text)).toBe(text));

  it("such as the name of every company in the S&P 500", () => {
    let company = 0;
    const names = funds.funds.SPY.step.map((step) => funds.companies[(company += step)]);
    expect(names.length).toBeGreaterThan(490);
    const taken = names.flatMap((n) => [`Sold 100 shares of ${n} at $41.20 on Monday.`, `${n} rose 3% in October.`]).filter((t) => cleaned(t) !== t);
    expect(taken).toEqual([]);
  });

  it("and a long text takes no time", () => {
    const start = performance.now();
    for (const text of ["1-".repeat(10_000), "a.".repeat(10_000), "Ab ".repeat(7_000), " ".repeat(20_000), "daughter Ann, ".repeat(1_500), "12 Oak ".repeat(3_000)]) findPrivate(text);
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});
