import { defineConfig } from '@playwright/test'
// Two runs with different ports can test each browser at the same time.
const port = Number(process.env.FIXTURE_PORT || 4475)
export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  workers: 1, retries: 0, timeout: 24_000,
  expect: { timeout: 5500 },
  use: {
    locale: 'zh-CN',
    baseURL: 'http://localhost:' + port,
    viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce',
    serviceWorkers: 'block', colorScheme: 'light',
  },
  projects: [{ name: 'WebKit', use: { browserName: 'webkit' } }, { name: 'Chromium', use: { browserName: 'chromium' } }],
  webServer: { command: 'npx tsx tests/fixture.ts', url: 'http://localhost:' + port + '/api/status', reuseExistingServer: false },
})
