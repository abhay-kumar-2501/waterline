/** Turns the legal names in fund reports ("PROCTER & GAMBLE CO/THE") into the names people use. */

/** Endings that say what kind of company it is, and nothing about which. */
const LEGAL =
  "inc|incorporated|corp|corporation|co|company|cos|companies|llc|lp|plc|p\\.l\\.c|ltd|limited|n\\.?v|s\\.?a|a/s|s/a|ag|se|ab|as|asa|oyj|abp|spa|sgps|kgaa|bhd|berhad|pcl|pjsc|psc|jsc|saa|sae|sab|sab de cv|sapi de cv|de cv|sa de cv|tbk pt|pt|tbk|nyrt|unl|holdings?|the|new|class [a-c]|cl [a-c]";
const ENDING = new RegExp(`(,?\\s+|/)\\(?(?:${LEGAL})\\)?\\.?$`, "i");
/** "Metro Inc/CN" and "Towne Bank/Portsmouth VA" name the place after a slash. "A/S" and "M/I Homes" do not. */
const PLACE = /(?<=[A-Za-z.)]{2})\s*\/\s*([A-Z][A-Za-z -]*)?$/;

export function cleanName(raw: string): string {
  let name = raw.replace(/\s+/g, " ").trim();
  for (;;) {
    const next = name.replace(PLACE, "").replace(ENDING, "").replace(/,?\s+(&|and)$/i, "").trim();
    // "JM AB" and "HP Inc" would say too little without their endings.
    if (next === name || next.replace(/[^A-Za-z0-9&+]/g, "").length < 3) break;
    name = next;
  }
  if (name === name.toUpperCase()) name = lower(name);
  return SHORT[name] ?? name;
}

/** Filers who write in capitals: short words are usually initials, longer ones are not. */
const lower = (name: string): string => {
  const words = name.split(" ");
  const most = words.length > 1 ? 3 : 5;
  return words.map((w) => (w.length <= most || w === "REIT" || /[.&+\d]/.test(w) ? w : w.replace(/[A-Z]+/g, (part) => part[0] + part.slice(1).toLowerCase()))).join(" ");
};

/** Every fund spells a name in its own way. Capitals only say less than mixed letters do. */
const readable = (spellings: readonly string[]) => {
  const mixed = spellings.filter((s) => s !== s.toUpperCase());
  return mixed.length ? mixed : spellings;
};

/** The name most funds agree on, once it is cleaned. */
export function bestName(spellings: readonly string[]): string {
  const names = readable(spellings).map(cleanName);
  const votes = (name: string) => names.filter((n) => n === name).length;
  return names.toSorted((a, b) => votes(b) - votes(a))[0];
}

/** The legal name, for a company that would share its short one with a larger company: "Merck KGaA", "Fuji Co Ltd (Ehime)". */
export function fullName(spellings: readonly string[]): string {
  const names = readable(spellings).map((s) => s.replace(/\/The$| \(The\)$/, ""));
  const [first] = names.toSorted((a, b) => Number(PLACE.test(b)) - Number(PLACE.test(a)) || b.length - a.length);
  return first.replace(PLACE, (_, place?: string) => (place ? ` (${place})` : ""));
}

/** Names that people know in a shorter or another form. */
const SHORT: Record<string, string> = {
  "3M Co": "3M",
  "Advanced Micro Devices": "AMD",
  "American Airlines Group": "American Airlines",
  ARM: "Arm",
  "BP PLC": "BP",
  "Banco Bilbao Vizcaya Argentaria": "BBVA",
  Blackrock: "BlackRock",
  "Cia de Saneamento Basico do Estado de Sao Paulo SABESP": "Sabesp",
  "Cie Financiere Richemont": "Richemont",
  "Cigna Group": "Cigna",
  "Cisco Systems": "Cisco",
  Crowdstrike: "CrowdStrike",
  "F5 Inc": "F5",
  "Fedex Freight": "FedEx Freight",
  Fox: "Fox Corp",
  "General Electric": "GE Aerospace",
  "Goldman Sachs Group": "Goldman Sachs",
  "International Business Machines": "IBM",
  Investor: "Investor AB",
  "LVMH Moet Hennessy Louis Vuitton": "LVMH",
  "Muenchener Rueckversicherungs-Gesellschaft AG in Muenchen": "Munich Re",
  News: "News Corp",
  "Novonesis (Novozymes) B": "Novonesis",
  "Oracle Systems": "Oracle",
  "Petroleo Brasileiro SA - Petrobras": "Petrobras",
  Pool: "Pool Corp",
  "Powszechna Kasa Oszczednosci Bank Polski": "PKO Bank Polski",
  Southern: "Southern Company",
  "Space Exploration Technologies": "SpaceX",
  "Taiwan Semiconductor Manufacturing": "Taiwan Semiconductor",
  "UnitedHealth Group": "UnitedHealth",
  "Usinas Siderurgicas de Minas Gerais S/A Usiminas": "Usiminas",
  Williams: "Williams Companies",
  // Reports cut these off after sixteen letters.
  "Alpha Modus Hold": "Alpha Modus",
  "EON Resources IN": "EON Resources",
  "Intea Fastighete": "Intea Fastigheter",
  "Rain Enhanc-cl A": "Rain Enhancement Technologies",
};
