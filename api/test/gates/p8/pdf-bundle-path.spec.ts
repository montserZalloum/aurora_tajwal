import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { resolvePrintBundleDirectory } from '../../../src/surfaces/reporting/export/pdf.js'

describe('PDF print bundle resolution', () => {
  let temporaryRoot: string | undefined
  afterEach(() => {
    if (temporaryRoot) rmSync(temporaryRoot, { recursive: true, force: true })
    temporaryRoot = undefined
  })

  it('finds app/dist-print when the Nest module URL has the dist/src shape', () => {
    temporaryRoot = mkdtempSync(join(tmpdir(), 'tajwal-pdf-bundle-'))
    const bundle = join(temporaryRoot, 'app', 'dist-print')
    mkdirSync(bundle, { recursive: true })
    writeFileSync(join(bundle, 'print.html'), '<html></html>')
    const distModule = join(temporaryRoot, 'api', 'dist', 'src', 'surfaces', 'reporting', 'export', 'pdf.js')

    expect(resolvePrintBundleDirectory(pathToFileURL(distModule).href, undefined)).toBe(bundle)
  })
})
