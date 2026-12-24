/**
 * End-to-end privacy check. Starts the real server on a throwaway database,
 * imports every sample file through the UI, records each request the page makes
 * and fails if any of them contains an identifier from the files.
 *
 *   npm i --no-save playwright && node e2e/import.mjs
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = fileURLToPath(new URL("../..", import.meta.url));
const out = join(root, "web/e2e/out");
const work = mkdtempSync(join(tmpdir(), "waterline-e2e-"));
const port = 8799;
const url = `http://127.0.0.1:${port}`;
mkdirSync(out, { recursive: true });

const SECRETS = [
  "whitcombe", "eleanor", "harold", "birchwood", "naperville", "4417", "8823", "9950", "536-22", "8841", "555-0142", "example.com", "gift from",
  "oyelaran", "marcus", "denise", "harbor", "mystic", "9034", "1177", "priya", "raman", "555-0199",
  "positions-lots", "statement.pdf", "activity.csv",
];

const python = join(root, ".venv/bin/python");
const env = { ...process.env, PYTHONPATH: join(root, "server") };
// Wash-sale windows move every day, so the files are written fresh.
execFileSync(python, [join(root, "samples/make_samples.py"), work], { env });
const server = spawn(python, ["-m", "wcc"], {
  cwd: root, stdio: ["ignore", "ignore", "pipe"],
  env: { ...env, WCC_DB: join(work, "book.duckdb"), WCC_PORT: String(port), WCC_OFFLINE: "1" },
});
let log = "";
server.stderr.on("data", (d) => (log += d));
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) process.exitCode = 1;
};

let browser;
try {
  for (let i = 0; ; i++) {
    const s = await fetch(`${url}/api/status`).then((r) => r.json(), () => null);
    if (s?.guard === "ready") break;
    if (i > 120) throw new Error(`server did not start\n${log}`);
    await new Promise((r) => setTimeout(r, 250));
  }
  browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const sent = [];
  const errors = [];
  page.on("request", (r) => sent.push(`${r.method()} ${r.url()} ${JSON.stringify(r.headers())} ${r.postData() ?? ""}`));
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(url);
  await page.getByText("No households yet").waitFor();

  for (const [file, shot] of [["positions-lots.csv", true], ["activity.csv", false], ["statement.pdf", true]]) {
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await page.setInputFiles('input[type="file"]', join(work, file));
    await page.getByRole("button", { name: "Show what will be saved" }).click();
    await page.getByText("This is everything that will be saved.").waitFor();
    const source = (await page.locator(".source").first().innerText()).toLowerCase();
    const visible = SECRETS.filter((s) => source.includes(s) && s !== "gift from");
    check(visible.length === 0, `${file}: preview covers identifiers ${visible.length ? `(shows ${visible})` : ""}`);
    if (shot) await page.screenshot({ path: join(out, `import-${file.split(".")[1]}.png`), fullPage: true });
    await page.getByRole("button", { name: "Save to database" }).click();
    await page.getByRole("tab", { name: "Actions" }).waitFor();
    if (file === "activity.csv") {
      await page.getByText("Wait to sell NKE").waitFor();
      check(await page.getByText("in a retirement account").first().isVisible(), "NKE is locked by the Roth IRA reinvestment");
      check(await page.getByText("Sell 1,100 PFE").isVisible(), "PFE is ready to harvest");
      check(await page.getByText("VNQ").first().isVisible(), "VNQ is on the do-not-buy list");
      await page.waitForTimeout(1200);
      await page.screenshot({ path: join(out, "household.png") });
    }
  }
  const posts = sent.filter((s) => s.startsWith("POST") && s.includes("/api/ingest"));
  check(posts.length === 3, `three imports were sent (${posts.length})`);
  const leaks = SECRETS.filter((s) => sent.some((r) => r.toLowerCase().includes(s)));
  check(leaks.length === 0, `${sent.length} requests contain no identifier ${leaks.length ? `(found ${leaks})` : ""}`);
  check(sent.every((r) => r.split(" ")[1].startsWith(url) || /^\w+ (blob|data):/.test(r)), "the page talked only to the local server");
  check(errors.length === 0, `no page errors ${errors.join(" | ")}`);
} finally {
  await browser?.close();
  server.kill();
  await new Promise((r) => server.once("exit", r));
}
for (const f of ["book.duckdb", "book.duckdb.wal"]) {
  let raw = "";
  try {
    raw = readFileSync(join(work, f), "latin1").toLowerCase();
  } catch {
    continue;
  }
  // Digits alone can occur by chance in a binary file; words cannot.
  const found = SECRETS.filter((s) => /[a-z]{4}/.test(s) && raw.includes(s));
  check(found.length === 0, `${f} contains no identifier ${found.length ? `(found ${found})` : ""}`);
}
check(!SECRETS.some((s) => /[a-z]{4}/.test(s) && log.toLowerCase().includes(s)), "the server log contains no identifier");
rmSync(work, { recursive: true, force: true });
