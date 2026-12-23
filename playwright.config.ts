import { defineConfig } from "@playwright/test";

const PORT = 4178;

/**
 * Browser tests of the production build. The build differs from a deployment only in its sign-in address, which points
 * at a name the tests answer themselves (see e2e/fake-backend.ts). Every request is intercepted: nothing here reaches
 * an aircraft provider, the real API or a real account.
 */
export default defineConfig({
  testDir: "e2e",
  testMatch: "*.spec.ts",
  outputDir: "e2e/.results",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0, // a test that only passes on the second try is a problem to fix, not to hide
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    timezoneId: "America/Indiana/Indianapolis",
    locale: "en-US",
    trace: "retain-on-failure",
    // Set only where Playwright's own Chromium cannot be downloaded.
    launchOptions: process.env.E2E_CHROMIUM_PATH ? { executablePath: process.env.E2E_CHROMIUM_PATH } : {},
  },
  projects: [
    { name: "phone", use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: `npx vite build --outDir e2e/.dist --emptyOutDir && npx vite preview --outDir e2e/.dist --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      VITE_NEON_AUTH_URL: "https://auth.e2e-test.neon.tech/neondb/auth",
      // Blank or fixed, so a developer's .env.local cannot leak into the test build.
      SERVERSIDE_NEON_VITE_NEON_AUTH_URL: "", VITE_AIRCRAFT_API_URL: "", VITE_HISTORY_API_URL: "", VITE_PROFILE_API_URL: "",
      VITE_MAPBOX_ACCESS_TOKEN: "", VITE_DEFAULT_CENTER_LAT: "39.7684", VITE_DEFAULT_CENTER_LON: "-86.1581", VITE_DEFAULT_RADIUS_MI: "7", VITE_POLL_INTERVAL_SECONDS: "20",
    },
  },
});
