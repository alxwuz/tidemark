import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

// `--mode blood` builds the page for the Blood app, which has its own bridge.
const bridge = fileURLToPath(new URL('./src-blood/ui/core.ts', import.meta.url));

export default defineConfig(({ mode }) => ({
  plugins: [svelte()],
  clearScreen: false,
  resolve: {
    alias: mode === 'blood' ? { '@tauri-apps/api/core': bridge, '@tauri-apps/api/event': bridge } : {},
  },
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  build: { target: 'es2022' },
}));
