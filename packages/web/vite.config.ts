import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 开发时把 API / SSE 代理到本地 server（默认 4737），保持同源。
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:4737', changeOrigin: true },
      '/ingest': { target: 'http://127.0.0.1:4737', changeOrigin: true },
      '/hitl': { target: 'http://127.0.0.1:4737', changeOrigin: true },
    },
  },
})
