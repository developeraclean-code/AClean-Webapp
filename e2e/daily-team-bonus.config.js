import {defineConfig} from '@playwright/test';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
export default defineConfig({testDir:'.',testMatch:'daily-team-bonus.spec.js',timeout:30000,reporter:'list',use:{baseURL:'http://127.0.0.1:3197'},webServer:{cwd:root,command:'npm run dev -- --host 127.0.0.1 --port 3197 --strictPort',url:'http://127.0.0.1:3197/e2e/fixtures/daily-team-bonus.html',reuseExistingServer:false}});
