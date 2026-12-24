/** Worst pair on #f4f7f9: ΔE 8.0 (deutan), 25.1 (normal vision). Gain has only 2.55:1 contrast, so never rely on it for text. */
export const COLORS = {
  gain: "#c4943a",
  loss: "#2f7fb0",
  locked: "#b0267e",
  idle: "#a9bcc8",
} as const;
export type LotState = keyof typeof COLORS;

export const LEGEND: [LotState, string][] = [
  ["gain", "Gain"],
  ["loss", "Loss, ready to harvest"],
  ["locked", "Loss, wash-sale locked"],
  ["idle", "Loss, small, in an IRA or unverified"],
];
