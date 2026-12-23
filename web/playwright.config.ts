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
})
