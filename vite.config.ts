import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  test: { environment: 'node', setupFiles: ['fake-indexeddb/auto'] },
} as any);
