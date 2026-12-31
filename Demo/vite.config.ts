import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  // The backend's CORS_ORIGINS and the upload bucket allow http://localhost:5173 by default,
  // so fail loudly instead of moving to another port.
  server: { port: 5173, strictPort: true },
  preview: { port: 5173, strictPort: true },
});
