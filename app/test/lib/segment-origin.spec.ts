import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SEGMENT_ORIGINS } from '@tajwal/contracts'
import { SEGMENT_ORIGIN_AR, segmentOriginLabel } from '../../src/lib/segment-origin'

/**
 * WS-E5 — ONE origin vocabulary (PD-673 R1/D2).
 *
 * Six surfaces show a segment's origin: T-1, T-4, T-6, T-8 and the two portals. Each used
 * to carry its own copy of the four Arabic phrases, so «the same word on two screens» was
 * only ever true by hand. The first block pins the phrases themselves; the second is the
 * guard that keeps it true — a screen that re-declares a local map is a second vocabulary
 * again, however faithful it is on the day it is written.
 */
describe('segment origin vocabulary', () => {
  it('spells every origin in end-user Arabic, never the enum key', () => {
    expect(SEGMENT_ORIGIN_AR).toEqual({
      device: 'من الجهاز',
      device_repaired: 'مصلح',
      supervisor_typed: 'يدوي',
      roster_suggestion_accepted: 'مقترح من الروستر — اعتمده المشرف',
    })
    for (const origin of SEGMENT_ORIGINS) {
      expect(SEGMENT_ORIGIN_AR[origin], origin).toBeTruthy()
      expect(SEGMENT_ORIGIN_AR[origin], origin).not.toBe(origin)
    }
  })

  it('has a phrase for a value outside the enum instead of rendering undefined', () => {
    expect(segmentOriginLabel('device')).toBe('من الجهاز')
    expect(segmentOriginLabel('roster_suggestion_accepted')).toBe('مقترح من الروستر — اعتمده المشرف')
    expect(segmentOriginLabel('correction')).toBe('مصدر آخر')
  })
})

/** Every source file under `src/pages`, so the guard below cannot be routed around. */
function pageSources(dir: string): { file: string; text: string }[] {
  const out: { file: string; text: string }[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...pageSources(full))
    else if (/\.tsx?$/.test(entry)) out.push({ file: full, text: readFileSync(full, 'utf8') })
  }
  return out
}

describe('the origin phrases are declared in exactly one module', () => {
  it('no page re-declares a segment origin map', () => {
    // A local map is an object literal that spells one of the origin VALUES. Matching on
    // the values (not the keys) is what catches `ORIGIN_AR`, `SEGMENT_ORIGIN_AR` and any
    // name a later screen picks for its own copy.
    const offenders = pageSources(join(process.cwd(), 'src/pages')).filter(({ text }) =>
      /:\s*['"]مقترح من الروستر — اعتمده المشرف['"]/.test(text) ||
      /:\s*['"]من الجهاز['"]/.test(text),
    )
    expect(offenders.map((o) => o.file)).toEqual([])
  })
})
