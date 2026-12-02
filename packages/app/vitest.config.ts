import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    include: ["**/*.test.ts"],
    exclude: ["node_modules/**", "dist/**"],
    // No tests yet; the app automation suite comes later.
    passWithNoTests: true,
  },
})
