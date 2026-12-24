/**
 * Federal income tax figures for 2026, in whole dollars.
 * Source: Revenue Procedure 2025-32, and sections 1211(b) and 1411 for the two amounts that are not indexed.
 */
export type Status = "joint" | "single" | "head";

interface Figures {
  standardDeduction: number;
  /** Top of each ordinary band, and the rate inside it, in thousandths. The last band has no top. */
  ordinary: readonly (readonly [top: number, rate: number])[];
  /** Long-term gains are taxed at 0% up to the first amount, 15% up to the second and 20% above it. */
  gains: readonly [zeroTo: number, fifteenTo: number];
  /** Investment income above this much total income pays 3.8% more. */
  surtaxFrom: number;
  minimumTax: { exemption: number; phaseOutFrom: number };
}

const bands = (...tops: number[]) =>
  [100, 120, 220, 240, 320, 350, 370].map((rate, i) => [tops[i] ?? Infinity, rate] as const);

export const LAW: Record<Status, Figures> = {
  joint: {
    standardDeduction: 32_200,
    ordinary: bands(24_800, 100_800, 211_400, 403_550, 512_450, 768_700),
    gains: [98_900, 613_700],
    surtaxFrom: 250_000,
    minimumTax: { exemption: 140_200, phaseOutFrom: 1_000_000 },
  },
  single: {
    standardDeduction: 16_100,
    ordinary: bands(12_400, 50_400, 105_700, 201_775, 256_225, 640_600),
    gains: [49_450, 545_500],
    surtaxFrom: 200_000,
    minimumTax: { exemption: 90_100, phaseOutFrom: 500_000 },
  },
  head: {
    standardDeduction: 24_150,
    ordinary: bands(17_700, 67_450, 105_700, 201_750, 256_200, 640_600),
    gains: [66_200, 579_600],
    surtaxFrom: 200_000,
    minimumTax: { exemption: 90_100, phaseOutFrom: 500_000 },
  },
};

/** Losses can offset this much of other income a year. The rest waits for next year. */
export const LOSS_LIMIT = 3_000;
export const SURTAX = 38;
export const GAINS_RATES = [0, 150, 200] as const;
/** The minimum tax is 26% up to this amount and 28% above it. */
export const MINIMUM_TAX = { rates: [260, 280], lowerRateTo: 244_500, phaseOutRate: 500 } as const;

/**
 * What Medicare adds to one person's premiums in a month, for doctors (part B) and drugs (part D) together, in cents: with
 * more income than this, two years earlier. The last step starts at its income, the others just above theirs.
 * Source: Centers for Medicare & Medicaid Services, figures for 2026.
 */
const steps = (...above: number[]) => [95_70, 240_40, 385_00, 529_60, 578_00].map((monthly, i) => [above[i], monthly] as const);
export const MEDICARE: Record<Status, readonly (readonly [above: number, monthly: number])[]> = {
  joint: steps(218_000, 274_000, 342_000, 410_000, 749_999.99),
  single: steps(109_000, 137_000, 171_000, 205_000, 499_999.99),
  head: steps(109_000, 137_000, 171_000, 205_000, 499_999.99),
};
