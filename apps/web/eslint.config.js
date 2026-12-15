import base from "@consentos/eslint-config";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";

export default [
  ...base,
  { ignores: ["dist/**", "playwright-report/**", "test-results/**"] },
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { "react-hooks": reactHooks },
    rules: { ...reactHooks.configs.recommended.rules, "no-console": "error", eqeqeq: ["error", "always", { null: "ignore" }] },
  },
];
