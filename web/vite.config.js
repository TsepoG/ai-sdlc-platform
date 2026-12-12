// @ts-check
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The web app is served by the API server under /app/ (ADR 0008), from web/dist.
export default defineConfig({
  root: import.meta.dirname,
  base: '/app/',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
});
