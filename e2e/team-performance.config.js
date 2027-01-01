import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
export default defineConfig({testDir:'.',testMatch:'team-performance.spec.js',timeout:30000,reporter:'list',projects:[{name:'desktop',use:{viewport:{width:1440,height:1000}}},{name:'mobile',use:{viewport:{width:390,height:844}}}],use:{baseURL:'http://127.0.0.1:3198'},webServer:{cwd:root,command:'npm run dev -- --host 127.0.0.1 --port 3198 --strictPort',url:'http://127.0.0.1:3198/e2e/fixtures/team-performance.html',reuseExistingServer:false}});
