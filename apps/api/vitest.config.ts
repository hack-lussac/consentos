import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["tests/unit/**/*.test.ts"], environment: "node" } },
      {
        test: {
          name: "integration",
          globalSetup: ["tests/integration/global-setup.ts"],
          include: ["tests/integration/**/*.test.ts", "tests/security/**/*.test.ts"],
          environment: "node",
          // Integration tests share one database; run files serially.
          fileParallelism: false,
          testTimeout: 15_000,
        },
      },
    ],
  },
});
