import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

export default defineConfig({
  plugins: [react()],
  // Resolve imports from ../shared against the website's own installation.
  resolve: { dedupe: ['react', 'react-dom', 'lucide-react'] },
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
    fs: { allow: [repoRoot] },
    proxy: {
      '/api': 'http://127.0.0.1:8787'
    }
  }
});
