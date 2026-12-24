import type { Config } from "tailwindcss";
import plugin from "tailwindcss/plugin";
import { color, font, text } from "./app/design.ts";

export default {
  content: ["./app/**/*.{ts,tsx}"],
  theme: {
    colors: { transparent: "transparent", current: "currentColor", ...color },
    fontFamily: { sans: font },
    fontSize: Object.fromEntries(Object.entries(text).map(([name, [size, lineHeight]]) => [name, [size, { lineHeight }]])),
    screens: { sm: "600px", md: "900px", lg: "1160px" },
    extend: {
      maxWidth: { page: "1240px", measure: "660px" },
      boxShadow: { float: "0 1px 2px rgb(12 34 52 / 0.12), 0 12px 32px rgb(12 34 52 / 0.16)" },
    },
  },
  plugins: [
    plugin(({ addBase, addUtilities }) => {
      addBase({
        html: { color: color.ink, fontFamily: font, colorScheme: "only light", WebkitTextSizeAdjust: "100%" },
        "::selection": { background: color.sand, color: color.ink },
        ":focus-visible": { outline: `2px solid ${color.buoy}`, outlineOffset: "3px", borderRadius: "2px" },
        // Browsers draw a black box around part of a drawing that was only clicked or dragged.
        ":focus:not(:focus-visible)": { outline: "none" },
      });
      addUtilities({
        ".flared": { fontVariationSettings: "'FLAR' 100", letterSpacing: "-0.018em" },
      });
    }),
  ],
} satisfies Config;
