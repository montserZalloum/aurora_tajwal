import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { listUnitDirs, loadUnit, loadUnitDir, unitDir } from '../../corpus/harness.js'

/**
 * `gate.md` §2.3's `fixtures-valid.spec.ts`:
 *
 *   > fixtures load (money as text, seconds exact, keys mapped, `dropped` reasoned)
 *
 * **THIS FILE IS GREEN TODAY AND THE ENGINE IS NOT INVOLVED.** Every assertion is a
 * statement about the validator's own proof: `loadUnit` succeeds on every unit
 * directory, and three deliberately-broken copies are refused naming the path. None of
 * it touches `createPayrollRunService`, so it stands whether or not T05 has landed —
 * the red in this wave lives in `expected-deltas-derived` and `corpus-05-maint`.
 *
 * Each refusal drives a copy of `_smoke` in a temp directory: the committed fixture is
 * never mutated and the four JSON files under `units/_smoke/` stay the validator's
 * positive control.
 */

function mutatedCopy(mutate: (dir: string) => void): string {
  const dir = join(mkdtempSync(join(tmpdir(), 'corpus-fixture-')), 'unit')
  cpSync(unitDir('_smoke'), dir, { recursive: true })
  mutate(dir)
  return dir
}

function readJson(file: string): Record<string, unknown> {
  return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
}

describe('p5 gate · corpus fixtures are valid', () => {
  it('loads every unit directory under api/test/corpus/units at its contract', () => {
    const dirs = listUnitDirs()
    expect(dirs.length).toBeGreaterThan(0)
    for (const dir of dirs) {
      const unit = loadUnitDir(dir)
      expect(unit.available, `${dir} should be extracted`).toBe(true)
      expect(unit.manifest.unit.length).toBeGreaterThan(0)
    }
  })

  it('refuses a money field turned numeric, naming the path', () => {
    const dir = mutatedCopy((target) => {
      const file = join(target, 'inputs.json')
      const inputs = readJson(file)
      const employees = inputs.employees as Array<Record<string, unknown>>
      employees[0]!.pay_rate = 600.0
      writeFileSync(file, JSON.stringify(inputs, null, 2))
    })
    expect(() => loadUnitDir(dir)).toThrow(/inputs\.employees\[0\]\.pay_rate/)
  })

  it('refuses an unmapped person_key (INV-8)', () => {
    const dir = mutatedCopy((target) => {
      const file = join(target, 'profile.json')
      const profile = readJson(file)
      const map = { ...(profile.person_map as Record<string, unknown>) }
      delete map['عوني ماجد نعوم']
      profile.person_map = map
      writeFileSync(file, JSON.stringify(profile, null, 2))
    })
    expect(() => loadUnitDir(dir)).toThrow(/not in profile\.person_map/)
  })

  it('carries every grid hours cell as integer seconds', () => {
    const unit = loadUnit('_smoke')
    for (const employee of unit.inputs.employees) {
      for (const seconds of Object.values(employee.hours_by_day)) {
        expect(Number.isInteger(seconds)).toBe(true)
      }
    }
    for (const pattern of unit.inputs.roster_patterns) {
      for (const seconds of Object.values(pattern.hours_by_day)) {
        expect(Number.isInteger(seconds)).toBe(true)
      }
    }
  })

  it('reasons every dropped entry, and pins the hand-written manifest', () => {
    const unit = loadUnit('_smoke')
    expect(Array.isArray(unit.manifest.dropped)).toBe(true)
    for (const entry of unit.manifest.dropped) {
      expect(typeof entry.reason).toBe('string')
      expect(entry.reason.length).toBeGreaterThan(0)
    }
    expect(unit.manifest.workbook_sha256).toBe('hand-written')
  })
})
