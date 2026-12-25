import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Hybrid architecture: `npm run dev` for the cloud-connected dev app,
// `npm run build` produces ONE self-contained HTML file (offline export,
// no cloud features baked in beyond whatever is in .env at build time).
export default defineConfig({
  base: './',
  // React + TypeScript for the Market Scanner (src/scanner); the rest of the app stays plain JS.
  plugins: [react(), viteSingleFile()],
  server: {
    host: process.env.HOST || '127.0.0.1',
    port: 5173,
    allowedHosts: ['.e2b.app'],
    proxy: { '/api': 'http://127.0.0.1:4100', '/build.json': 'http://127.0.0.1:4100' }   // Express API and built release manifest (npm run api)
  },
  build: {
    copyPublicDir: false, // postbuild copies main assets only; V2 is an independent artifact
    target: 'es2019',
    cssCodeSplit: false,
    assetsInlineLimit: 100000000,
    rollupOptions: { output: { inlineDynamicImports: true } }
  }
});
