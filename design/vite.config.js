// The design preview: a stand-alone demo with made-up data, kept in the visitor's browser. It never talks to Firebase.
//   npx vite --config design/vite.config.js            local
//   npx vite build --config design/vite.config.js      → dist-design/ (deployed to a Hosting preview channel, see CLAUDE.md)
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  build: { outDir: '../dist-design', emptyOutDir: true },
  server: { port: 5174, strictPort: true },
});
