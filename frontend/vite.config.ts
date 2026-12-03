/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    host: true,
    port: 5173,
    // Docker on Windows doesn't forward file events through bind mounts; poll instead,
    // once a second (faster polling costs a lot of CPU on a small laptop).
    watch:
      process.env.VITE_USE_POLLING === 'true'
        ? { usePolling: true, interval: 1000, binaryInterval: 3000 }
        : undefined,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    testTimeout: 20_000,
  },
})
