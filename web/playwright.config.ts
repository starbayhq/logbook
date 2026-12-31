import { existsSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { defineConfig } from '@playwright/test'

const webkit = process.env.BROWSER === 'webkit'
const shell = process.env.BROWSER === 'chromium'
// On Linux with both drivers, headless WebKit can spend a second per page
// waiting for the NVIDIA driver. Use Mesa for these tests unless configured.
const mesa = '/usr/share/glvnd/egl_vendor.d/50_mesa.json'
if (webkit && !process.env.__EGL_VENDOR_LIBRARY_FILENAMES && !process.env.__EGL_VENDOR_LIBRARY_DIRS &&
    existsSync(mesa) && existsSync('/usr/share/glvnd/egl_vendor.d/10_nvidia.json')) {
  process.env.__EGL_VENDOR_LIBRARY_FILENAMES = mesa
  process.env.LP_NUM_THREADS ??= '1'
}

// While one test waits for the browser, another can run.
// The headless shell can run more pages on the same CPUs.
const byCPU = Math.floor(availableParallelism() * (shell ? 2 : 1.5))
const byMemory = Math.floor(process.availableMemory() / ((webkit ? 768 : 512) * 1024 ** 2))

// Every test has its own server, notes and browser storage. They use the program in ../bin.
export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  use: webkit ? { browserName: 'webkit' } : shell ? {} : { channel: 'chrome' },
  fullyParallel: true,
  workers: Math.max(1, Math.min(byCPU, byMemory, 24)),
  // Only what fails takes this long. A busy machine of GitHub can need more than the 5 seconds that are usual.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.GITHUB_ACTIONS ? [['line'], ['github']] : 'line',
  // WebKit on Linux now and then fails to keep a file. The report then calls the test flaky.
  retries: webkit ? 1 : 0,
})
