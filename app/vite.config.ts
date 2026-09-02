import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const pkg = (name: string) =>
  fileURLToPath(new URL(`../packages/${name}/src`, import.meta.url))

// The workspace packages are consumed from source so the dev server keeps HMR
// over the shared dataset and contracts. `tsc -b` still resolves them through
// their `exports` map (dist), so the types the app is checked against are the
// published ones. — P0-T01
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@tajwal/contracts': pkg('contracts'),
      '@tajwal/seed-data': pkg('seed-data'),
    },
  },
})
