import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('.',import.meta.url));
const project=fileURLToPath(new URL('../..',import.meta.url));
const mock=fileURLToPath(new URL('./mock-client.js',import.meta.url));
export default defineConfig({
 root,envDir:root,
 plugins:[{name:'local-ui-fixtures',enforce:'pre',resolveId(source){if(/(?:^|\/)supabaseClient\.js$/.test(source))return mock;}},react()],
 server:{host:'127.0.0.1',port:4180,strictPort:true,fs:{allow:[project]}},
 preview:{host:'127.0.0.1',port:4180,strictPort:true},
 build:{outDir:fileURLToPath(new URL('../../dist-ui-preview',import.meta.url)),emptyOutDir:true,chunkSizeWarningLimit:2000},
});
