import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";
import moduleBoundaries from "./rules/module-boundaries.js";

export const consentosPlugin = { rules: { "module-boundaries": moduleBoundaries } };

/** Base config for all TypeScript packages. */
export const base = tseslint.config(
  { ignores: ["**/dist/**", "**/coverage/**", "**/node_modules/**", "**/*.config.*", "**/database/generated/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    plugins: { consentos: consentosPlugin },
    rules: {
      "consentos/module-boundaries": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/no-explicit-any": "error",
      "no-console": ["error", { allow: ["warn", "error"] }],
      eqeqeq: ["error", "always"],
      "no-eval": "error",
      "no-implied-eval": "error",
    },
  },
  {
    files: ["**/tests/**", "**/*.test.ts"],
    rules: { "@typescript-eslint/no-non-null-assertion": "off" },
  },
);

export default base;
