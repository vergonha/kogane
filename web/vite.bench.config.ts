import { defineConfig } from 'vite';

export default defineConfig({
  root: 'bench',
  base: '/',
  build: { outDir: '.dist', emptyOutDir: true, rollupOptions: { input: 'bench/harness.html' }, target: 'es2022' },
  worker: { format: 'es' },
});
