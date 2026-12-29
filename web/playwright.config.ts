import { defineConfig } from '@playwright/test'

// Every test has its own server, notes and browser profile, so they can all
// run at the same time. They use the program in ../bin.
export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  fullyParallel: true,
  workers: 5,
  // Only what fails takes this long. A busy machine of GitHub can need more than the 5 seconds that are usual.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.GITHUB_ACTIONS ? [['line'], ['github']] : 'line',
  // WebKit on Linux now and then fails to keep a file. The report then calls the test flaky.
  retries: process.env.BROWSER === 'webkit' ? 1 : 0,
})
