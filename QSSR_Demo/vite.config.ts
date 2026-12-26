import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `npm run demo` runs without a backend; `npm run dev` proxies to the local server.
export default defineConfig(({ command }) => {
  const standalone = process.env.npm_lifecycle_event === 'demo';
  return {
    plugins: [react(), tailwindcss()],
    build: { rollupOptions: { input: { user: 'index.html', admin: 'admin.html' } } },
    server: command === 'serve' && !standalone ? {
      proxy: {
        '/api/admin': 'http://127.0.0.1:3002',
        '/api': 'http://127.0.0.1:3001',
        '/socket.io': { target: 'http://127.0.0.1:3001', ws: true },
      },
    } : {},
  };
});
