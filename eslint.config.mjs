import next from "eslint-config-next";

/** The PWA's own code. The Python API under services/ is linted by ruff in the API job. */
export default [
  { ignores: [".next/**", "out/**", "node_modules/**", "services/**", "next-env.d.ts", "public/**"] },
  ...next,
  {
    rules: {
      // Notes render markdown, not remote images; the sanitiser is what decides what an <img> may be.
      "@next/next/no-img-element": "off",
    },
  },
  {
    // Tool config files are single default exports by design.
    files: ["*.config.mjs", "next.config.mjs", "postcss.config.mjs"],
    rules: { "import/no-anonymous-default-export": "off" },
  },
];
