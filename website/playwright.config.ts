import { defineConfig } from '@playwright/test';

export default defineConfig({ testDir: './tests', outputDir: 'tests/.results', workers: 4, fullyParallel: true, use: { browserName: 'chromium' } });
