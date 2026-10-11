import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const pkg = (name: string) =>
  fileURLToPath(new URL(`../packages/${name}/src`, import.meta.url))
const apiPort = process.env.PORT ?? '3000'

// The workspace packages are consumed from source so the dev server keeps HMR
// over the shared dataset and contracts. `tsc -b` still resolves them through
// their `exports` map (dist), so the types the app is checked against are the
// published ones. — P0-T01
export default defineConfig({
  plugins: [react()],
  // Repo-root .env holds every secret (CONVENTIONS §7); only the VITE_-prefixed
  // ones are ever exposed to client code, so pointing envDir here (instead of
  // the default app/) does not leak DATABASE_URL/SESSION_SECRET/etc. into the
  // bundle — it only lets the dev-only superadmin quick-login button read
  // VITE_DEV_SUPERADMIN_LOGIN/PASSWORD.
  envDir: fileURLToPath(new URL('..', import.meta.url)),
  // The app fetches `/api` relative to its own origin (src/api/client.ts), so the
  // dev server forwards it to the API on PORT (repo-root .env, default 3000) — the
  // same shape the walk's serve.mjs gives app/dist. Without it Vite answers 404.
  server: {
    proxy: {
      '/api': {
        target: `http://localhost:${apiPort}`,
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyRes', (_proxyRes, _request, response) => {
            response.setHeader('x-qa-upstream-port', apiPort)
          })
        },
      },
    },
  },
  resolve: {
    alias: {
      '@tajwal/contracts': pkg('contracts'),
      '@tajwal/seed-data': pkg('seed-data'),
    },
  },
})
