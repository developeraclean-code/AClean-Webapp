import { defineConfig, devices } from '@playwright/test';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const vite = join(dirname(require.resolve('vite/package.json')), 'bin/vite.js');
export default defineConfig({
  testDir: '.', testMatch: 'deleted-audit.spec.js', workers: 1, timeout: 30_000,
  reporter: 'list', use: { baseURL: 'http://127.0.0.1:3198', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['iPhone 13'], browserName: 'chromium' } },
  ],
  webServer: {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    command: `"${process.execPath}" "${vite}" --host 127.0.0.1 --port 3198 --strictPort`,
    url: 'http://127.0.0.1:3198', reuseExistingServer: false,
  },
});
