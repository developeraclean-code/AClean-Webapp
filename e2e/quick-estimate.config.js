import { defineConfig, devices } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
export default defineConfig({ testDir: '.', testMatch: 'quick-estimate.spec.js', workers: 1, retries: 0, timeout: 60000, reporter: 'list', outputDir: join(tmpdir(), 'aclean-estimate-test-results'), use: { baseURL: process.env.QUICK_ESTIMATE_BASE_URL || 'http://127.0.0.1:5173', acceptDownloads: true }, projects: [{name:'desktop',use:devices['Desktop Chrome']},{name:'mobile',use:devices['Pixel 7']}] });
