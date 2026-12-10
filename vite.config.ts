import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";
import { targetPlatform } from "./scripts/target-platform.mjs";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const manifest = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const appConfig = JSON.parse(readFileSync(new URL("./src-tauri/tauri.conf.json", import.meta.url), "utf8"));

const revision = spawnSync("git", ["rev-parse", "--short=12", "HEAD"], { encoding: "utf8", cwd: fileURLToPath(new URL(".", import.meta.url)) });
const builtAt = new Date().toISOString();
export default defineConfig({
  define: {
    __BUILD_TIME__: JSON.stringify(builtAt),
    __BUILD_REVISION__: JSON.stringify(revision.status === 0 ? revision.stdout.trim() : ""),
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
