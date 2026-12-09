
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolveBackendPort } from './config/backendPort.mjs'

export default defineConfig(() => {
  const backendPort = resolveBackendPort()
  return {
    plugins: [react()],
    server: {
      port: 5173,
      host: '0.0.0.0',
      proxy: {
        '/api': {
          target: `http://127.0.0.1:${backendPort}`,
          changeOrigin: true
        },
        '/ws': {
          target: `ws://127.0.0.1:${backendPort}`,
          ws: true,
          changeOrigin: true
        }
      }
    }
  }
})
