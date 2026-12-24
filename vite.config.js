import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const p = (f) => fileURLToPath(new URL(f, import.meta.url));

export default defineConfig(({ command }) => ({
  root: 'web',
  envDir: '..',
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
      // The fake checkout page exists only on the local dev server.
      input: { main: p('web/index.html'), admin: p('web/admin.html'), terms: p('web/terms.html'), ...(command === 'serve' ? { pay: p('web/pay-mock.html') } : {}) },
    },
  },
  server: {
    fs: { allow: ['..'] }, // docs/whatsapp-templates.json, shown in the admin settings
    port: 5173,
    strictPort: true,
    proxy: {
      '/api/ics': { target: 'http://127.0.0.1:5001', rewrite: (p) => p.replace('/api/ics', '/demo-yoga/europe-west1/ics') },
      '/api/paymentNotify': {
        target: 'http://127.0.0.1:5001',
        rewrite: (path) => path.replace(/^\/api\/paymentNotify/, '/demo-yoga/europe-west1/paymentNotify'),
      },
    },
  },
}));
