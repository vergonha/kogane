import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

// one entry per page; Go reads static/dist/.vite/manifest.json via {{asset "name"}}
export default defineConfig({
  base: '/ap0/dist/',
  plugins: [tailwindcss()],
  build: {
    outDir: '../static/dist',
    emptyOutDir: true,
    manifest: true,
    rollupOptions: {
      input: { auth: 'src/auth.ts', dashboard: 'src/dashboard.ts', manga: 'src/manga.ts', reader: 'src/reader.ts', error: 'src/error.ts' },
    },
  },
});
