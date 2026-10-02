import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  dayOf,
  hoursBetween,
  postDeviceImport,
  queueItemsForPerson,
  readRecord,
  readSegments,
  seedAttendanceRuleLayer,
  seedInoutWorld,
} from '../../fixtures/inout/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * `gates/inout/cross-file-night.spec.ts` — PD-673 §17, the question the study flags as
 * «inferred rather than observed».
 *
 * ## The question
 * A device ships punches per FILE, and a night shift crosses a file boundary: the IN at 22:00
 * is on file N, the OUT at 06:00 the next morning is on file N+1. Does the pair form anyway, or
 * does the second file open an `unpaired_punch` on a person who is already at work?
 *
 * §17 says the observed behaviour is INFERRED, and §14's remedy is a carry-over window: a
 * punch may be attributed to the PRECEDING entry_date (the 22:00 date) when it arrives on the
 * file that follows. The real question this spec answers is therefore narrow and falsifiable:
 * **does a lone IN in one file stay unpaired and raise a queue item when the matching OUT
 * arrives in the next file?**
 *
 * ## Read the result before writing the work
 * The importer tracks claimed punches PER FILE (`import.service.ts:1192-1198` /
 * `pairing.service.ts:55-66` pass a claimed-set built per batch), so the optimistic
 * expectation was that this ALREADY works and the spec is a guard. If it turns out to fail,
 * the failure message is the evidence WS-C needs and this spec is the witness that pins it. If
 * it passes, PD-673 §17's «carry the lone IN into the next file» work is DROPPED — which is
 * the more useful outcome, and the reason the spec is written against the real importer rather
 * than against a hand-built pair.
 *
 * ## No overnight queue item
 * A person who clocked in at 22:00 and is working at 06:00 is not an exception, so the spec
 * asserts the absence of `unpaired_punch`/`orphan_out` items. `queue_sla.blocks_close` is set
 * by the rule layer seeded in `beforeEach` (PD-147), so a raised item would also have blocked
 * the month close.
 */

const PERIOD = '2026-07'
const NIGHT_DATE = dayOf(PERIOD, 8)
const NEXT_DATE = dayOf(PERIOD, 9)

describe('PD-673 · a night shift split across two device files still pairs (flips in WS-C)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    await seedAttendanceRuleLayer()
  })

  it.fails('PD-673 xfail (flips in WS-C): an IN on file N and its OUT on file N+1 form ONE pair spanning midnight, with no open unpaired_punch left behind', async () => {
    const { agent } = await app.asStaff()
    const world = await seedInoutWorld({ period: PERIOD })

    // File N: the lone IN. Alone in its file, the OUT is nowhere to be found.
    const fileN = await postDeviceImport(agent, world, [
      { date: NIGHT_DATE, time: '22:00', state: 'Check In' },
    ])
    expect(
      fileN.status,
      `file N (the lone IN) must be accepted — got ${fileN.status} (${fileN.text})`,
    ).toBe(201)

    // File N+1: the OUT, on the next calendar day, in a SEPARATE import — the whole point of
    // the test. `pairing.service.ts` is handed a claimed-punch set built per BATCH, so the
    // IN from file N is not in this batch's claim set.
    const fileN1 = await postDeviceImport(agent, world, [
      { date: NEXT_DATE, time: '06:00', state: 'Check Out' },
    ])
    expect(
      fileN1.status,
      `file N+1 (the late OUT) must be accepted — got ${fileN1.status} (${fileN1.text})`,
    ).toBe(201)

    const expectedSeconds = hoursBetween('22:00', '06:00', true)

    // THE ROOT FAILURE, asserted first. The importer builds its claimed-punch set per BATCH
    // (`import.service.ts:1192-1198` → `pairing.service.ts:55-66`), so file N+1 has no idea an
    // IN is outstanding: the two punches never meet, and BOTH stay dangling. Asserting the
    // record first would only report the symptom; this names the cause.
    const segments = await readSegments(ownerPool(), world.personId, world.contractId, NIGHT_DATE)
    expect(
      segments,
      'PD-673 §17 — the OUT in file N+1 must find the IN from file N and close it into ONE ' +
        'segment. Today the per-batch claimed-punch set means the two never meet: the 22:00 IN ' +
        'stays unpaired and the 06:00 OUT is written off as orphan_out',
    ).toHaveLength(1)

    // The pair spans midnight, so per §13 it belongs to the 22:00 date.
    const record = await readRecord(ownerPool(), world.contractId, NIGHT_DATE)
    expect(
      record?.device_seconds,
      'PD-673 §17 — an IN in one file pairs with its OUT in the next, and the 8 h lands on ' +
        'the 22:00 entry_date (day_key = in_at::date)',
    ).toBe(expectedSeconds)

    expect(
      segments[0]?.entry_date,
      'the cross-file night segment carries the date it STARTED on',
    ).toBe(NIGHT_DATE)
    expect(
      segments[0]?.duration_seconds,
      'the paired segment is 8 h — the IN and OUT are 8 hours apart across midnight',
    ).toBe(expectedSeconds)

    // The load-bearing negative: nothing is left dangling. A worker mid-shift is not an
    // exception, so no unpaired punch may survive the second import.
    const items = await queueItemsForPerson(ownerPool(), world.personId)
    expect(
      items.filter((item) => item.status !== 'closed' && item.status !== 'resolved'),
      'PD-673 §17 — the late OUT closes the lone IN, so no unpaired_punch or orphan_out may ' +
        'remain open once both files are in',
    ).toEqual([])

    // And the OUT's own day carries nothing of its own.
    const nextDay = await readRecord(ownerPool(), world.contractId, NEXT_DATE)
    expect(
      nextDay,
      'PD-673 §13 — the 06:00 OUT belongs to the 22:00 coverage day, so it does not open a ' +
        'record on the next date',
    ).toBeUndefined()
  })
})
