import type { Config } from "tailwindcss";
export default {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#1e1e1e", panel: "#262626", line: "#363636", ink: "#dadada", dim: "#8a8a8a", accent: "#a78bfa",
      },
    },
  },
  plugins: [],
} satisfies Config;
