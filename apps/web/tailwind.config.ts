import type { Config } from "tailwindcss";

/**
 * ConsentOS "registry" palette: cool paper, ink, hairline rules, notary green for actions and verified
 * states, registry navy for the frame and a brass seal used only for the organization seal.
 * Every colour is a CSS variable (src/index.css), so the whole app follows one theme, light and dark.
 */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  darkMode: "media",
  theme: {
    extend: {
      colors: {
        paper: "rgb(var(--paper) / <alpha-value>)",
        surface: "rgb(var(--surface) / <alpha-value>)",
        ink: "rgb(var(--ink) / <alpha-value>)",
        muted: "rgb(var(--muted) / <alpha-value>)",
        rule: "rgb(var(--rule) / <alpha-value>)",
        notary: "rgb(var(--notary) / <alpha-value>)",
        caution: "rgb(var(--caution) / <alpha-value>)",
        danger: "rgb(var(--danger) / <alpha-value>)",
        navy: "rgb(var(--navy) / <alpha-value>)",
        seal: "rgb(var(--seal) / <alpha-value>)",
        success: "rgb(var(--success) / <alpha-value>)",
      },
      fontFamily: { sans: ['"Public Sans"', "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"] },
      fontSize: { display: ["1.75rem", { lineHeight: "2.25rem", letterSpacing: "-0.02em", fontWeight: "700" }] },
      boxShadow: {
        panel: "0 1px 0 rgb(var(--rule) / 0.7)",
        lift: "0 12px 32px -12px rgb(var(--navy) / 0.25)",
      },
    },
  },
} satisfies Config;
