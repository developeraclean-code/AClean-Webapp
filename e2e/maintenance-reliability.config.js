import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  testDir: '.', testMatch: 'maintenance-reliability.spec.js', workers: 1, reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:3198' },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'] } }, { name: 'mobile', use: { ...devices['Pixel 7'] } }],
  webServer: { cwd: fileURLToPath(new URL('..', import.meta.url)), command: `"${process.execPath}" node_modules/vite/bin/vite.js --host 127.0.0.1 --port 3198 --strictPort`, url: 'http://127.0.0.1:3198', reuseExistingServer: false },
});
