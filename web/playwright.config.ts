import { defineConfig } from '@playwright/test'

// Every test has its own server, notes and browser profile, so they can all
// run at the same time. They use the program in ../bin.
export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  fullyParallel: true,
  workers: 5,
  timeout: 30_000,
  expect: { timeout: 5000 },
  reporter: 'line',
  // WebKit on Linux now and then fails to open a page or to keep a file. The report then calls the test flaky.
  retries: process.env.BROWSER === 'webkit' ? 1 : 0,
})
