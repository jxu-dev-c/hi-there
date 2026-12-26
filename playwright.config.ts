import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  workers: 1, retries: 0, timeout: 24_000,
  expect: { timeout: 5500 },
  use: {
    baseURL: 'http://localhost:4475',
    viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce',
    serviceWorkers: 'block', colorScheme: 'light',
  },
  projects: [{ name: 'WebKit', use: { browserName: 'webkit' } }, { name: 'Chromium', use: { browserName: 'chromium' } }],
  webServer: { command: 'npx tsx tests/fixture.ts', url: 'http://localhost:4475/api/status', reuseExistingServer: false },
})
