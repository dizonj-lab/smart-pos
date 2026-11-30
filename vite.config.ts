import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Build version shown in the app and checked by tablets to know when to update.
// GIT_SHA comes from the environment (the Docker build passes it); outside Docker we ask git.
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const sha = (() => {
  if (process.env.GIT_SHA) return process.env.GIT_SHA.slice(0, 7);
  try { return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; }
})();
const builtAt = new Date().toISOString();
const build = `${pkg.version}+${builtAt.replace(/[-:]/g, '').slice(0, 13)}${sha ? '.' + sha : ''}`;
export const APP_INFO = { version: pkg.version, build, builtAt, sha };

/** Writes dist/version.json, which open tablets poll to learn that a newer build is out. */
const versionFile = (): Plugin => ({
  name: 'version-file',
  apply: 'build',
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(APP_INFO) }); },
});

export default defineConfig({
  plugins: [react(), versionFile()],
  base: './',
  // In development, /api goes to a sync service started with: node server/server.mjs (DATA_DIR=./data/dev PORT=8787)
  server: { proxy: { '/api': { target: 'http://127.0.0.1:8787', rewrite: (p: string) => p.replace(/^\/api/, '') } } },
  define: { __APP_INFO__: JSON.stringify(APP_INFO) },
  test: { environment: 'node', setupFiles: ['fake-indexeddb/auto'] },
} as any);
