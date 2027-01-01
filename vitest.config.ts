import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 180_000,
    sequence: { concurrent: true },
    // Each test starts several compilers.
    maxConcurrency: 3,
    maxWorkers: "50%",
  },
});
