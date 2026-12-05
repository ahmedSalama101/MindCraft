import type { Config } from "tailwindcss";
export default {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // One name per token in app/globals.css. The three accent jobs stay separate on purpose: a
      // component that paints text says `accent-ink`, one that paints a fill says `accent`, and one that
      // paints text on a fill says `on-accent`. Existing names (bg, panel, line, ink, dim, accent) are
      // unchanged, so no component had to move for this layer to land.
      colors: {
        bg: "rgb(var(--bg) / <alpha-value>)",
        panel: "rgb(var(--panel) / <alpha-value>)",
        sunken: "rgb(var(--sunken) / <alpha-value>)",
        line: "rgb(var(--line) / <alpha-value>)",
        "line-strong": "rgb(var(--line-strong) / <alpha-value>)",
        ink: "rgb(var(--ink) / <alpha-value>)",
        dim: "rgb(var(--dim) / <alpha-value>)",
        accent: {
          DEFAULT: "rgb(var(--accent) / <alpha-value>)",
          ink: "rgb(var(--accent-ink) / <alpha-value>)",
        },
        "on-accent": "rgb(var(--on-accent) / <alpha-value>)",
        "accent-2": {
          DEFAULT: "rgb(var(--accent-2) / <alpha-value>)",
          ink: "rgb(var(--accent-2-ink) / <alpha-value>)",
        },
        "on-accent-2": "rgb(var(--on-accent-2) / <alpha-value>)",
        danger: "rgb(var(--danger) / <alpha-value>)",
        success: "rgb(var(--success) / <alpha-value>)",
        warning: "rgb(var(--warning) / <alpha-value>)",
        info: "rgb(var(--info) / <alpha-value>)",
        focus: "rgb(var(--focus) / <alpha-value>)",
      },
    },
  },
  plugins: [],
} satisfies Config;
