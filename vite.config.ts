import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";
import { targetPlatform } from "./scripts/target-platform.mjs";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const manifest = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const appConfig = JSON.parse(readFileSync(new URL("./src-tauri/tauri.conf.json", import.meta.url), "utf8"));

export default defineConfig({
  define: {
    __APP_NAME__: JSON.stringify(appConfig.productName),
    __APP_VERSION__: JSON.stringify(manifest.version),
  },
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
  test: { include: ["src/**/*.test.{ts,tsx}"] },
});
