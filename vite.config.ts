import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { targetPlatform } from "./scripts/target-platform.mjs";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  resolve: {
    alias: {
      "@platform-shortcuts": fileURLToPath(
        new URL(`./config/shortcuts/${targetPlatform()}.json`, import.meta.url),
      ),
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  plugins: [react(), tailwindcss()],
  server: { port: 1420, strictPort: true },
  clearScreen: false,
  test: { include: ["src/**/*.test.ts"] },
});
