import base from "@consentos/eslint-config";

export default [
  ...base,
  // Vendored IAB scripts (shipped to browsers as-is) are not our source code.
  { ignores: ["src/modules/iab/assets/**"] },
  // `x == null` deliberately means "null or undefined"; every other loose comparison is still an error.
  { rules: { eqeqeq: ["error", "always", { null: "ignore" }] } },
];
