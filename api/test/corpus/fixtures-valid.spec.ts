import { describe, expect, it } from 'vitest'
import { listUnitDirs, loadUnitDir } from './harness.js'

/**
 * `fixtures-valid.spec.ts` — every committed corpus fixture must pass the seven
 * contract rules (spec §6.3; task P5-T24's proof). `loadUnitDir` re-implements the
 * Python validator in TypeScript, so this is the same check the extractor ran:
 * money-as-string, seconds exact, mapped keys, `dropped` with reasons, the closed
 * exception kinds/sources, `expected` keyed column→line_type, and the nine profile
 * keys. A fixture that fails here must not be committed.
 *
 * It reads the committed JSON only — no workbook, no engine (`CONVENTIONS §5`).
 */
describe('corpus fixtures satisfy the fixture contract', () => {
  const dirs = listUnitDirs()

  it('finds at least the hand-written smoke fixture', () => {
    expect(dirs.length).toBeGreaterThan(0)
  })

  it.each(dirs)('%s passes loadUnitDir', (dir) => {
    const unit = loadUnitDir(dir)
    expect(unit.available).toBe(true)
    expect(Object.keys(unit.profile.person_map).length).toBeGreaterThan(0)
    expect(Object.keys(unit.expected.cells).length).toBeGreaterThan(0)
  })
})
