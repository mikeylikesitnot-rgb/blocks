import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { pdfAssets } from '../server/pdf-assets.js';

export default defineConfig({
  plugins: [react(), pdfAssets()],
  root: '.',
  server: { proxy: { '/api': 'http://localhost:3009' } },
  preview: { proxy: { '/api': 'http://localhost:3009' } },
});
