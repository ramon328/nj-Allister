import { readFileSync } from "node:fs";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

/**
 * Carga .env.local sin dependencias (no hay dotenv en el proyecto).
 * Lo ya definido en el entorno manda: `E2E_ALLOW_ORDERS=1 npm run test:e2e` funciona igual.
 */
function loadEnvFile(file: string) {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const [, key, raw] = m;
    if (process.env[key] !== undefined) continue;
    process.env[key] = raw.replace(/^(['"])([\s\S]*)\1$/, "$2");
  }
}
loadEnvFile(path.join(__dirname, ".env.local"));

export default defineConfig({
  testDir: "./e2e",
  // Base real compartida: nada en paralelo.
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  outputDir: "test-results",
  use: {
    baseURL: process.env.E2E_BASE_URL || "http://localhost:3005",
    headless: true,
    locale: "es-CL",
    timezoneId: "America/Santiago",
    // Sin animaciones GSAP/Lenis: pruebas más rápidas y estables.
    reducedMotion: "reduce",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    navigationTimeout: 45_000,
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "desktop",
      dependencies: ["setup"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    {
      name: "mobile",
      dependencies: ["setup"],
      // iPhone 13 (390 px) emulado en Chromium: solo se instala Chromium.
      use: { ...devices["iPhone 13"], browserName: "chromium" },
    },
  ],
});
