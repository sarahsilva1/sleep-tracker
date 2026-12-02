import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vitest/config";

// Tests run against an in-memory IndexedDB and a fake cloud, never the real database.
export default defineConfig({
  plugins: [svelte()],
  test: {
    environment: "jsdom",
    setupFiles: ["src/lib/__tests__/setup.ts"],
    include: ["src/**/*.test.ts"],
  },
});
