import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const appRoot = fileURLToPath(new URL('.', import.meta.url))
const outDir = resolve(appRoot, 'dist-print')

async function filesIn(directory: string): Promise<string[]> {
  try {
    const entries = await readdir(directory, { withFileTypes: true })
    const nested = await Promise.all(entries.map((entry) => {
      const path = resolve(directory, entry.name)
      return entry.isDirectory() ? filesIn(path) : [path]
    }))
    return nested.flat()
  } catch {
    return []
  }
}

async function sourceHash(): Promise<{ sha256: string; files: number }> {
  const files = (await Promise.all(['src/print', 'src/ui'].map((path) => filesIn(resolve(appRoot, path)))))
    .flat()
    .toSorted((a, b) => relative(appRoot, a).localeCompare(relative(appRoot, b)))
  const hash = createHash('sha256')
  for (const file of files) {
    hash.update(relative(appRoot, file).replaceAll('\\', '/'))
    hash.update('\0')
    hash.update(await readFile(file))
    hash.update('\0')
  }
  return { sha256: hash.digest('hex'), files: files.length }
}

function printBuildHash(): Plugin {
  return {
    name: 'tajwal-print-build-hash',
    async closeBundle() {
      const result = await sourceHash()
      await mkdir(outDir, { recursive: true })
      await writeFile(resolve(outDir, 'build-hash.json'), `${JSON.stringify(result, null, 2)}\n`)
    },
  }
}

export default defineConfig({
  root: appRoot,
  envDir: resolve(appRoot, '..'),
  publicDir: false,
  plugins: [react(), printBuildHash()],
  base: '/print/',
  build: {
    outDir,
    emptyOutDir: true,
    rollupOptions: { input: resolve(appRoot, 'print.html') },
  },
})
