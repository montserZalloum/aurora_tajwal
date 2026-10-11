import {
  DOMAIN_ERROR_CODES,
  DomainError,
  clonePriceListSchema,
  createPriceListSchema,
  priceListItemsSchema,
  updatePriceListSchema,
} from '@tajwal/contracts'
import type { PriceListItemDiffRow, PriceListItemsInput } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import { createPriceListService } from '../../../src/kernel/org/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import { ORG_VALID_FROM, type LookupsFixture, seedLookupsFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-1 exit gate — gate.md §2, row `gates/p1/price-list-preview-diff.spec.ts`
 * (CONVENTIONS §4): "bulk item update with `?preview=true` returns added/changed/removed;
 * active lists reject writes; clone carries `valid_from`".
 *
 * CONVENTIONS §4 states the rule and its verdict in one line: «No bulk change without a
 * preview … A bulk endpoint that only says "ok" is a defect.» A-4's diff modal is the
 * user-facing half — three cells changed, and the operator is shown exactly three lines
 * before confirming — but the half that has to be TESTED is the other one: a preview that
 * has already written the change is not a preview, it is a confirmation dialog after the
 * fact, and it is indistinguishable from a correct one until somebody cancels.
 *
 * That is why the central assertion here is not on the counts. `replaceItems` in preview
 * mode is handed a payload that changes one cell, adds one and drops one; a preview that
 * secretly applied it would leave the table with three rows, exactly as it found it. A
 * count-only test passes against that. So the table is snapshotted before and compared
 * cell by cell afterwards, and the apply case is asserted alongside it so that "wrote
 * nothing" cannot be satisfied by a `replaceItems` that never writes in either mode.
 *
 * The immutability half is INV-15's reasoning applied to money the client has already
 * agreed to (0102's own comment): editing an ACTIVE list in place silently reprices
 * invoices already issued, so an active list refuses BOTH modes — «the preview of a
 * change that cannot be saved is a worse answer than the refusal» — and the only route
 * through is `clone()`, which opens a draft at a new `valid_from` in the same series carrying every item.
 *
 * Red until P1-T04, which replaces `createPriceListService()` in
 * `api/src/kernel/org/index.ts`. There is no database backstop to lean on here: 0102 puts
 * no trigger on `price_list`, deliberately, so every clause in this file is the service's
 * to keep.
 */

/** The A-4 matrix as the fixture seeds it: three cells of one billing title × grade. */
const SEEDED = {
  regular: '2.5000',
  overtime: '3.7500',
  rest_pay: '5.0000',
} as const

/** The three edits A-4's modal is asked to explain: one changed, one added, one dropped. */
const CHANGED_REGULAR = '2.7500'
const ADDED_HOLIDAY_UNWORKED = '1.2500'

/**
 * The SAME three rates as `SEEDED`, spelled with the fewest decimals that still name the
 * money. `price_list_item.unit_rate` is `NUMERIC(18,4)` (CONVENTIONS §3) and the driver
 * hands it back at the column's scale — `'2.5000'` — while the payload schema
 * `positiveMoneyString` accepts one to four places, so `'2.5'` is a legal spelling of the
 * cell that already says `'2.5000'`. This is not a contrived payload: it is what A-4 posts
 * the moment a form trims its trailing zeros, or an operator types a rate the short way.
 */
const SEEDED_SPELLED_SHORT = {
  regular: '2.5',
  overtime: '3.75',
  rest_pay: '5',
} as const

/** `CHANGED_REGULAR` — a rate that genuinely moved — spelled the same short way. */
const CHANGED_REGULAR_SHORT = '2.75'

const CTX: WriteContext = {
  actorId: fixtureId('USERPRICEADMIN', 1),
  actorRole: 'super_admin',
  realm: 'staff',
  requestId: fixtureId('REQPRICEDIFF', 1),
}

/** `noUncheckedIndexedAccess` makes `rows[0]` optional; a missing row is a failure. */
function only<T>(rows: readonly T[], what: string): T {
  const row = rows[0]
  if (row === undefined) throw new Error(`expected one ${what} and found none`)
  return row
}

async function refused(attempt: () => Promise<unknown>): Promise<DomainError> {
  let allowed: unknown
  try {
    allowed = await attempt()
  } catch (error) {
    if (error instanceof DomainError) return error
    throw error
  }
  throw new Error(
    `the write was allowed (it returned ${JSON.stringify(allowed)}); it must be refused`,
  )
}

type Cell = {
  billing_title_id: string
  grade_id: string | null
  hour_class: string
  unit_rate: string
  uom: string
}

/**
 * The stored matrix, read straight from the table rather than through the service under
 * test. A preview that wrote its change would be invisible to a re-read that went back
 * through the same code path.
 *
 * `archived_at IS NULL` because the stored MATRIX is the live cells. Migration 0108 —
 * which landed after this file was written — gave `price_list_item` a surrogate key and
 * an `archived_at`, so that removing a cell from the A-4 matrix archives it instead of
 * needing the DELETE grant INV-10 withholds; every read path filters on it. Without the
 * filter this helper asserts that a removed cell physically leaves the table, which is
 * the one shape the invariant forbids and which the apply-mode case below explicitly
 * licenses a superseding column to avoid. `stillArchived()` is the other half: the row
 * is out of the matrix AND still on disk, which is what phase 7 needs to explain an
 * invoice from the cell that priced it.
 */
async function storedItems(priceListId: string): Promise<Cell[]> {
  const { rows } = await ownerPool().query<Cell>(
    `SELECT billing_title_id, grade_id, hour_class, unit_rate::text AS unit_rate, uom
       FROM price_list_item WHERE price_list_id = $1 AND archived_at IS NULL
        ORDER BY hour_class`,
    [priceListId],
  )
  return rows
}

/** The rates of the cells this list has archived, by hour class. */
async function archivedItems(priceListId: string): Promise<Cell[]> {
  const { rows } = await ownerPool().query<Cell>(
    `SELECT billing_title_id, grade_id, hour_class, unit_rate::text AS unit_rate, uom
       FROM price_list_item WHERE price_list_id = $1 AND archived_at IS NOT NULL
        ORDER BY hour_class`,
    [priceListId],
  )
  return rows
}

/** `hour_class → rate`, the shape an assertion failure is readable in. */
function ratesByClass(cells: readonly Cell[]): Record<string, string> {
  return Object.fromEntries(cells.map((cell) => [cell.hour_class, cell.unit_rate]))
}

function cellKey(row: PriceListItemDiffRow): string {
  return `${row.billing_title_id}|${row.grade_id ?? ''}|${row.hour_class}`
}

/**
 * The payload A-4 posts: `regular` repriced, `overtime` repeated unchanged,
 * `holiday_unworked` added, `rest_pay` left out — which is how a `PUT` of the whole
 * matrix says "removed".
 */
function editedMatrix(lookups: LookupsFixture): PriceListItemsInput {
  const grade = lookups.gradeIds[2]
  return priceListItemsSchema.parse([
    {
      billing_title_id: lookups.billingTitleId,
      grade_id: grade,
      hour_class: 'regular',
      unit_rate: CHANGED_REGULAR,
    },
    {
      billing_title_id: lookups.billingTitleId,
      grade_id: grade,
      hour_class: 'overtime',
      unit_rate: SEEDED.overtime,
    },
    {
      billing_title_id: lookups.billingTitleId,
      grade_id: grade,
      hour_class: 'holiday_unworked',
      unit_rate: ADDED_HOLIDAY_UNWORKED,
    },
  ])
}

/**
 * The seeded matrix posted back WHOLE with every rate spelled short — nothing added,
 * nothing left out, `regular` at whatever `regularRate` names and `uom` at the schema's
 * default `hour`, which is what the fixture seeded. Everything the diff could report is
 * therefore held still except the one question this pair of cases is about: whether it can
 * tell two spellings of one rate from two rates.
 */
function matrixSpelledShort(lookups: LookupsFixture, regularRate: string): PriceListItemsInput {
  const grade = lookups.gradeIds[2]
  return priceListItemsSchema.parse([
    {
      billing_title_id: lookups.billingTitleId,
      grade_id: grade,
      hour_class: 'regular',
      unit_rate: regularRate,
    },
    {
      billing_title_id: lookups.billingTitleId,
      grade_id: grade,
      hour_class: 'overtime',
      unit_rate: SEEDED_SPELLED_SHORT.overtime,
    },
    {
      billing_title_id: lookups.billingTitleId,
      grade_id: grade,
      hour_class: 'rest_pay',
      unit_rate: SEEDED_SPELLED_SHORT.rest_pay,
    },
  ])
}

describe('A-4 · a bulk item update in PREVIEW mode returns the diff and writes nothing', () => {
  let lookups: LookupsFixture

  beforeEach(async () => {
    // Per TEST: setup.ts truncates in a `beforeEach`, so a `beforeAll` fixture is gone
    // before the first case runs. The list is seeded `draft`, the editable state.
    lookups = await seedLookupsFixture()
  })

  it('names every added, changed and removed cell, with both rates on the changed one', async () => {
    const service = createPriceListService()
    const diff = await service.replaceItems(
      lookups.priceListId,
      editedMatrix(lookups),
      'preview',
      CTX,
    )

    expect(diff.priceListId).toBe(lookups.priceListId)
    expect(diff.mode, "'preview' is the promise that nothing was written").toBe('preview')

    // Three separate arrays rather than one list with a `change` column, because the
    // three counts are the sentence the modal leads with (the module's own note).
    expect(diff.added).toHaveLength(1)
    expect(diff.changed).toHaveLength(1)
    expect(diff.removed).toHaveLength(1)
    expect(diff.unchangedCount, 'overtime was repeated at its own rate').toBe(1)

    const added = only(diff.added, 'added row')
    expect(cellKey(added)).toBe(
      `${lookups.billingTitleId}|${lookups.gradeIds[2]}|holiday_unworked`,
    )
    expect(added.change).toBe('added')
    expect(added.unit_rate_before, 'an added cell has no before').toBeNull()
    expect(added.unit_rate_after, 'money is a decimal STRING (INV-5)').toBe(ADDED_HOLIDAY_UNWORKED)

    const changed = only(diff.changed, 'changed row')
    expect(changed.hour_class).toBe('regular')
    expect(changed.change).toBe('changed')
    // Both sides, because the modal's whole job is «2.5000 ← 2.7500» and a diff that
    // carried only the new rate would tell the operator nothing they did not just type.
    expect(changed.unit_rate_before).toBe(SEEDED.regular)
    expect(changed.unit_rate_after).toBe(CHANGED_REGULAR)

    const removed = only(diff.removed, 'removed row')
    expect(removed.hour_class).toBe('rest_pay')
    expect(removed.change).toBe('removed')
    expect(removed.unit_rate_before).toBe(SEEDED.rest_pay)
    expect(removed.unit_rate_after, 'a removed cell has no after').toBeNull()
  })

  it('previews, adds and updates the single all-grades cell, and rejects its duplicate in the payload', async () => {
    const service = createPriceListService()
    const allGrades = priceListItemsSchema.parse([{
      billing_title_id: lookups.billingTitleId,
      grade_id: null,
      hour_class: 'regular',
      unit_rate: '6.2500',
    }])
    expect(priceListItemsSchema.safeParse([...allGrades, ...allGrades]).success).toBe(false)

    const preview = await service.replaceItems(lookups.priceListId, allGrades, 'preview', CTX)
    expect(preview.added).toMatchObject([{ billing_title_id: lookups.billingTitleId, grade_id: null, hour_class: 'regular' }])
    expect(await storedItems(lookups.priceListId)).toHaveLength(3)

    await service.replaceItems(lookups.priceListId, allGrades, 'apply', CTX)
    expect(await storedItems(lookups.priceListId)).toMatchObject([{
      billing_title_id: lookups.billingTitleId,
      grade_id: null,
      hour_class: 'regular',
      unit_rate: '6.2500',
    }])

    const changed = priceListItemsSchema.parse([{ ...allGrades[0]!, unit_rate: '7.2500' }])
    const diff = await service.replaceItems(lookups.priceListId, changed, 'apply', CTX)
    expect(diff.changed).toMatchObject([{ billing_title_id: lookups.billingTitleId, grade_id: null, unit_rate_before: '6.2500', unit_rate_after: '7.2500' }])
    expect(await storedItems(lookups.priceListId)).toMatchObject([{ grade_id: null, unit_rate: '7.2500' }])
  })

  it('leaves the stored matrix byte-for-byte as it found it', async () => {
    // THE clause a count-only test would miss. The payload changes one cell, adds one and
    // drops one — so a preview that had already applied it would leave THREE rows behind,
    // exactly the number it started with. Only the contents tell the two apart.
    const before = await storedItems(lookups.priceListId)
    expect(ratesByClass(before), 'the fixture matrix, before anything is asked of it').toEqual({
      regular: SEEDED.regular,
      overtime: SEEDED.overtime,
      rest_pay: SEEDED.rest_pay,
    })

    const service = createPriceListService()
    await service.replaceItems(lookups.priceListId, editedMatrix(lookups), 'preview', CTX)

    const after = await storedItems(lookups.priceListId)
    expect(after, 'a preview writes NOTHING — same cells, same rates, same uom').toEqual(before)
    expect(ratesByClass(after)['regular'], 'the repriced cell was not repriced').toBe(
      SEEDED.regular,
    )
    expect(
      ratesByClass(after)['rest_pay'],
      'and the dropped cell was not dropped',
    ).toBe(SEEDED.rest_pay)
    expect(ratesByClass(after)['holiday_unworked'], 'and the added cell was not added').toBe(
      undefined,
    )
  })

  it('returns the SAME diff in apply mode, and then the matrix IS the payload', async () => {
    // The control that makes the case above bite: `replaceItems` must be capable of
    // writing, or "wrote nothing" is satisfied by a method that never writes at all.
    //
    // It is also where INV-10 has to be faced honestly. The application role holds no
    // DELETE grant on any business table (0002, `inv-10.spec.ts`), so P1-T04 cannot make
    // `rest_pay` disappear with a `DELETE`. What the gate requires is the OUTCOME — after
    // an apply, the matrix is the payload and nothing else — and how that is reached
    // (a superseding column added by a later 01xx migration, a versioned item row) is
    // P1-T04's decision. Silently keeping a cell the operator deleted is not one of the
    // options: phase 7 prices every billed hour off these rows.
    const service = createPriceListService()
    const preview = await service.replaceItems(
      lookups.priceListId,
      editedMatrix(lookups),
      'preview',
      CTX,
    )
    const applied = await service.replaceItems(
      lookups.priceListId,
      editedMatrix(lookups),
      'apply',
      CTX,
    )

    expect(applied.mode).toBe('apply')
    expect(applied.added, 'the same computation, saved rather than discarded').toEqual(
      preview.added,
    )
    expect(applied.changed).toEqual(preview.changed)
    expect(applied.removed).toEqual(preview.removed)
    expect(applied.unchangedCount).toBe(preview.unchangedCount)

    expect(ratesByClass(await storedItems(lookups.priceListId))).toEqual({
      regular: CHANGED_REGULAR,
      overtime: SEEDED.overtime,
      holiday_unworked: ADDED_HOLIDAY_UNWORKED,
    })

    const readBack = await service.items(lookups.priceListId)
    expect(
      readBack.map((item) => item.hour_class).sort(),
      'the matrix the service reads back is the matrix that was posted',
    ).toEqual(['holiday_unworked', 'overtime', 'regular'])

    // The other half of "not dropped by a DELETE": the cell the operator removed is out of
    // the matrix and still on disk, at the rate it carried. Phase 7 prices every billed hour
    // off these rows, and an invoice raised last month has to stay explicable by the cell
    // that priced it (0108's COMMENT ON COLUMN says exactly this).
    expect(ratesByClass(await archivedItems(lookups.priceListId))).toEqual({
      rest_pay: SEEDED.rest_pay,
    })
  })

  it('calls the current matrix, re-posted with the rates spelled shorter, three UNCHANGED cells', async () => {
    // CONVENTIONS §4 from the other side, and the reason this case exists at all.
    //
    // `computeDiff` decided "changed" by comparing the two rates as TEXT —
    // `before.unit_rate !== item.unit_rate`. The stored side of that comparison always
    // arrives from the driver at the column's scale, because `unit_rate` is NUMERIC(18,4);
    // the payload side is whatever `positiveMoneyString` let through, one to four places.
    // So re-posting the CURRENT matrix with nothing touched and only the trailing zeros
    // trimmed classed all three cells as `changed`, reported `unchangedCount = 0`, and in
    // apply mode wrote that fiction into the audit event whose stated purpose is that «the
    // event alone explains what the matrix used to say» — against the very rows phase 7
    // prices invoices from. The operator was told every rate had moved, and the only way to
    // discover none had was to save it and compare. A preview that cannot tell a change
    // from a no-op is not a preview; it is three integers with a modal around them.
    //
    // Reverting the fix means putting `!sameRate(before.unit_rate, item.unit_rate)` back to
    // `before.unit_rate !== item.unit_rate` in `computeDiff`. This case then goes red with
    // three phantom `changed` rows and an `unchangedCount` of 0.
    const service = createPriceListService()
    const diff = await service.replaceItems(
      lookups.priceListId,
      matrixSpelledShort(lookups, SEEDED_SPELLED_SHORT.regular),
      'preview',
      CTX,
    )

    // `toEqual([])` rather than a length, so a failure names the cells the diff invented.
    expect(diff.added, 'every cell in the payload is already in the matrix').toEqual([])
    expect(
      diff.changed,
      '"2.5" and "2.5000" are one rate — nothing here was repriced',
    ).toEqual([])
    expect(diff.removed, 'the whole matrix was posted back, so nothing was dropped').toEqual([])
    expect(diff.unchangedCount, 'three cells, and the operator touched none of them').toBe(3)
  })

  it('still calls a real reprice a change when it too is spelled short, and states it back at the column scale', async () => {
    // The control that makes the case above bite, in the shape this file already uses for
    // "wrote nothing": a diff that had stopped detecting anything at all — every cell
    // `unchanged`, always — passes it. So the SAME short spelling is used here for a rate
    // that genuinely moved (2.75 against a stored 2.5000) and it still has to land in
    // `changed`, with the two cells around it still counted as untouched.
    //
    // The second half is the scale. `unit_rate_after` is both the rate the apply writes and
    // the rate the modal shows opposite the old one, so it has to be stated at the scale the
    // column holds — otherwise the operator reads «2.5000 ← 2.75» and A-4 re-opens on a row
    // whose rate appears to have changed again between the diff and the GET. Asserting the
    // constant alone would only pin a string, so the apply and the read-back are here too:
    // the diff row and the matrix the service hands back afterwards agree character for
    // character. Reverting `rateAsStored()` to the raw payload value turns that last
    // assertion red on its own.
    const service = createPriceListService()
    const preview = await service.replaceItems(
      lookups.priceListId,
      matrixSpelledShort(lookups, CHANGED_REGULAR_SHORT),
      'preview',
      CTX,
    )

    expect(preview.added).toEqual([])
    expect(preview.removed).toEqual([])
    expect(
      preview.unchangedCount,
      'overtime and rest_pay were re-posted at their own rates, short-spelled',
    ).toBe(2)

    const changed = only(preview.changed, 'changed row')
    expect(changed.hour_class).toBe('regular')
    expect(changed.change).toBe('changed')
    expect(changed.unit_rate_before, 'the stored rate, as the column holds it').toBe(SEEDED.regular)
    expect(changed.unit_rate_after, 'the submitted rate, restated at the column scale').toBe(
      CHANGED_REGULAR,
    )

    await service.replaceItems(
      lookups.priceListId,
      matrixSpelledShort(lookups, CHANGED_REGULAR_SHORT),
      'apply',
      CTX,
    )
    const readBack = await service.items(lookups.priceListId)
    const regular = only(
      readBack.filter((item) => item.hour_class === 'regular'),
      'regular cell',
    )
    expect(
      regular.unit_rate,
      'the rate the diff promised and the rate a later GET returns are the same characters',
    ).toBe(changed.unit_rate_after)
  })
})

describe('A-4 · an ACTIVE price list refuses writes in either mode', () => {
  let active: LookupsFixture

  beforeEach(async () => {
    active = await seedLookupsFixture({ priceListStatus: 'active' })
  })

  it('refuses the apply with 409 DatedRowStarted and leaves the rates alone', async () => {
    // 0102: «Editing an active list in place would silently reprice invoices already
    // issued.» The refusal is the same code as a started commercial contract because it
    // is the same rule — a dated row whose validity has begun is superseded, never edited.
    const service = createPriceListService()
    const error = await refused(() =>
      service.replaceItems(active.priceListId, editedMatrix(active), 'apply', CTX),
    )

    expect(error.code).toBe(DOMAIN_ERROR_CODES.DatedRowStarted)
    expect(error.status).toBe(409)
    expect(ratesByClass(await storedItems(active.priceListId))).toEqual({
      regular: SEEDED.regular,
      overtime: SEEDED.overtime,
      rest_pay: SEEDED.rest_pay,
    })
  })

  it('refuses the PREVIEW too, rather than showing a diff that cannot be saved', async () => {
    // The module's own words. A modal that lists three changes and then fails on confirm
    // teaches the operator that the preview is decoration; the refusal has to arrive at
    // the moment they ask, on the screen where the answer is «clone this list».
    const service = createPriceListService()
    const error = await refused(() =>
      service.replaceItems(active.priceListId, editedMatrix(active), 'preview', CTX),
    )

    expect(error.code).toBe(DOMAIN_ERROR_CODES.DatedRowStarted)
    expect(error.status).toBe(409)
  })

  it('refuses an in-place update of the list header', async () => {
    const service = createPriceListService()
    const error = await refused(() =>
      service.update(
        active.priceListId,
        updatePriceListSchema.parse({
          name_ar: 'قائمة تجريبية',
          valid_from: '2026-07-01',
          valid_to: null,
          status: 'active',
        }),
        CTX,
      ),
    )

    expect(error.code).toBe(DOMAIN_ERROR_CODES.DatedRowStarted)
    expect(error.status).toBe(409)

    const { rows } = await ownerPool().query<{ valid_from: string; status: string }>(
      'SELECT valid_from::text AS valid_from, status FROM price_list WHERE id = $1',
      [active.priceListId],
    )
    const unchanged = only(rows, 'price list')
    expect(unchanged.valid_from).toBe(ORG_VALID_FROM)
    expect(unchanged.status).toBe('active')
  })

  it('still accepts writes to a DRAFT list on the same contract', async () => {
    // The mirror image. A service that refused every write would pass all three cases
    // above and make A-4 unusable — a draft list is exactly the thing that is meant to be
    // edited, and it is what `clone()` hands back.
    const draft = await seedLookupsFixture({
      n: 2,
      commercialContractId: active.commercialContractId,
    })

    const service = createPriceListService()
    const diff = await service.replaceItems(draft.priceListId, editedMatrix(draft), 'apply', CTX)

    expect(diff.mode).toBe('apply')
    expect(ratesByClass(await storedItems(draft.priceListId))['regular']).toBe(CHANGED_REGULAR)
    expect(
      ratesByClass(await storedItems(active.priceListId))['regular'],
      'and the active list next to it did not move',
    ).toBe(SEEDED.regular)
  })
})

describe('A-4 · clone is the only way to change an active list, and it carries valid_from', () => {
  let active: LookupsFixture
  /** The day the new prices start. The series groups versions; valid_from orders them. */
  const clonedFrom = '2027-01-01'

  beforeEach(async () => {
    active = await seedLookupsFixture({ priceListStatus: 'active' })
  })

  it('opens a draft at the requested valid_from, in the same series, with every item', async () => {
    const service = createPriceListService()
    const source = await service.get(active.priceListId)
    const clone = await service.clone(
      active.priceListId,
      clonePriceListSchema.parse({ valid_from: clonedFrom }),
      CTX,
    )

    expect(clone.id).not.toBe(active.priceListId)
    expect(clone.valid_from, 'the requested date, not the source date and not today').toBe(
      clonedFrom,
    )
    expect(clone.status, 'a clone opens editable').toBe('draft')
    expect(clone.cloned_from_id, 'the chain says which list this one came from').toBe(
      active.priceListId,
    )
    expect(clone.series_id, 'a clone stays in its source series').toBe(source.series_id)
    expect(clone.name_ar, 'a clone keeps the name operators use to select the list').toBe(source.name_ar)
    expect(clone.commercial_contract_id).toBe(active.commercialContractId)

    // Every item copied: a clone that arrived empty would silently price the next period
    // at nothing, and phase 7 reports a missing cell as a billing gap rather than zero.
    expect(ratesByClass(await storedItems(clone.id))).toEqual({
      regular: SEEDED.regular,
      overtime: SEEDED.overtime,
      rest_pay: SEEDED.rest_pay,
    })
  })

  it('copies an all-grades cell (grade_id NULL) instead of failing on its derived id', async () => {
    // L9 finding (11 Oct 2026): the copied item's id was md5(… || grade_id || …), and a NULL
    // grade turns the whole concatenation NULL — A-4 «نسخ إلى قائمة جديدة» answered 500.
    await ownerPool().query(
      `INSERT INTO price_list_item
         (id, price_list_id, billing_title_id, grade_id, hour_class, unit_rate, uom)
       VALUES ($1, $2, $3, NULL, 'holiday_unworked', 9.5, 'hour')`,
      [fixtureId('PLIALLGRADES', 1), active.priceListId, active.billingTitleId],
    )
    const clone = await createPriceListService().clone(
      active.priceListId,
      clonePriceListSchema.parse({ valid_from: clonedFrom }),
      CTX,
    )
    const { rows } = await ownerPool().query<{ id: string | null; unit_rate: string }>(
      `SELECT id, unit_rate::text AS unit_rate FROM price_list_item
        WHERE price_list_id = $1 AND grade_id IS NULL AND archived_at IS NULL`,
      [clone.id],
    )
    const copied = only(rows, 'copied all-grades cell')
    expect(copied.id).toBeTruthy()
    expect(copied.unit_rate).toBe('9.5000')
    expect(await storedItems(clone.id)).toHaveLength(4)
  })

  it('keeps the series stable when a draft list gets a new display name', async () => {
    const service = createPriceListService()
    const source = await service.get(active.priceListId)
    const clone = await service.clone(
      active.priceListId,
      clonePriceListSchema.parse({ valid_from: clonedFrom }),
      CTX,
    )
    const renamed = await service.update(
      clone.id,
      updatePriceListSchema.parse({
        name_ar: 'قائمة سنوية بمرجع داخلي جديد',
        valid_from: clone.valid_from,
        valid_to: clone.valid_to,
        status: clone.status,
      }),
      CTX,
    )

    expect(renamed.name_ar).not.toBe(source.name_ar)
    expect(renamed.series_id, 'a display-name change cannot split the source lineage').toBe(source.series_id)
  })

  it('leaves the source list untouched and still active', async () => {
    const service = createPriceListService()
    await service.clone(
      active.priceListId,
      clonePriceListSchema.parse({ valid_from: clonedFrom }),
      CTX,
    )

    const { rows } = await ownerPool().query<{ valid_from: string; status: string }>(
      'SELECT valid_from::text AS valid_from, status FROM price_list WHERE id = $1',
      [active.priceListId],
    )
    const source = only(rows, 'source price list')
    expect(source.status, 'the source is superseded when the CLONE activates, not now').toBe(
      'active',
    )
    expect(source.valid_from).toBe(ORG_VALID_FROM)
    expect(ratesByClass(await storedItems(active.priceListId))).toEqual({
      regular: SEEDED.regular,
      overtime: SEEDED.overtime,
      rest_pay: SEEDED.rest_pay,
    })
  })

  it('closes an open predecessor when a blank same-series version is activated', async () => {
    const service = createPriceListService()
    const source = await service.get(active.priceListId)
    const successor = await service.create(
      createPriceListSchema.parse({
        commercial_contract_id: active.commercialContractId,
        series_id: source.series_id,
        name_ar: 'إصدار 2027',
        valid_from: clonedFrom,
        valid_to: null,
        status: 'draft',
      }),
      CTX,
    )

    await service.update(
      successor.id,
      updatePriceListSchema.parse({
        name_ar: successor.name_ar,
        valid_from: successor.valid_from,
        valid_to: successor.valid_to,
        status: 'active',
      }),
      CTX,
    )

    const { rows } = await ownerPool().query<{ id: string; valid_to: string | null; status: string }>(
      'SELECT id, valid_to::text AS valid_to, status FROM price_list WHERE id = ANY($1::text[]) ORDER BY id',
      [[active.priceListId, successor.id]],
    )
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.id === active.priceListId)).toMatchObject({
      valid_to: clonedFrom,
      status: 'superseded',
    })
    expect(rows.find((row) => row.id === successor.id)?.status).toBe('active')
  })

  it('refuses a clone activated before its source starts', async () => {
    const service = createPriceListService()
    const source = await service.get(active.priceListId)
    const clone = await service.clone(
      source.id,
      clonePriceListSchema.parse({ valid_from: '2025-12-31' }),
      CTX,
    )

    const error = await refused(() => service.update(
      clone.id,
      updatePriceListSchema.parse({
        name_ar: clone.name_ar,
        valid_from: clone.valid_from,
        valid_to: null,
        status: 'active',
      }),
      CTX,
    ))

    expect(error.status).toBe(409)
    expect(error.messageAr).toContain('بعد النسخة المصدر')
    await expect(service.get(source.id)).resolves.toMatchObject({ status: 'active', valid_to: null })
  })

  it('refuses a forward version whose open range overlaps a later live version', async () => {
    const service = createPriceListService()
    const source = await service.get(active.priceListId)
    const laterId = fixtureId('PLSERIESLATER', 1)
    await ownerPool().query(
      `INSERT INTO price_list
         (id, series_id, legal_entity_id, commercial_contract_id, name_ar, valid_from, status, created_by)
       SELECT $1, series_id, legal_entity_id, commercial_contract_id, 'إصدار لاحق', '2027-01-01', 'active', $3
         FROM price_list WHERE id = $2`,
      [laterId, source.id, CTX.actorId],
    )
    const clone = await service.clone(
      source.id,
      clonePriceListSchema.parse({ valid_from: '2026-06-01' }),
      CTX,
    )

    const error = await refused(() => service.update(
      clone.id,
      updatePriceListSchema.parse({
        name_ar: clone.name_ar,
        valid_from: clone.valid_from,
        valid_to: null,
        status: 'active',
      }),
      CTX,
    ))

    expect(error.status).toBe(409)
    expect(error.messageAr).toContain('تتداخل')
    await expect(service.get(source.id)).resolves.toMatchObject({ status: 'active', valid_to: null })
    await expect(service.get(laterId)).resolves.toMatchObject({ status: 'active', valid_from: '2027-01-01' })
  })

  it('routes a direct active create in an existing series through activation checks', async () => {
    const service = createPriceListService()
    const source = await service.get(active.priceListId)
    const successor = await service.create(createPriceListSchema.parse({
      commercial_contract_id: source.commercial_contract_id,
      series_id: source.series_id,
      name_ar: 'إصدار مباشر',
      valid_from: clonedFrom,
      valid_to: null,
      status: 'active',
    }), CTX)

    expect(successor.status).toBe('active')
    await expect(service.get(source.id)).resolves.toMatchObject({
      status: 'superseded',
      valid_to: clonedFrom,
    })
  })

  it('refuses activation when two non-draft predecessors cover the new start', async () => {
    const service = createPriceListService()
    const source = await service.get(active.priceListId)
    const secondId = fixtureId('PLSERIESSECOND', 1)
    await ownerPool().query(
      `INSERT INTO price_list
         (id, series_id, legal_entity_id, commercial_contract_id, name_ar, valid_from, status, created_by)
       SELECT $1, series_id, legal_entity_id, commercial_contract_id, 'إصدار حي آخر', $3::date, 'active', $4
         FROM price_list WHERE id = $2`,
      [secondId, source.id, ORG_VALID_FROM, CTX.actorId],
    )
    const draft = await service.create(createPriceListSchema.parse({
      commercial_contract_id: source.commercial_contract_id,
      series_id: source.series_id,
      name_ar: 'مسودة اختبار',
      valid_from: clonedFrom,
      valid_to: null,
      status: 'draft',
    }), CTX)

    const error = await refused(() => service.update(
      draft.id,
      updatePriceListSchema.parse({
        name_ar: draft.name_ar,
        valid_from: draft.valid_from,
        valid_to: null,
        status: 'active',
      }),
      CTX,
    ))
    expect(error.status).toBe(409)
    expect(error.messageAr).toContain('أكثر من قائمة')
  })

  it('hands back a list the operator can actually edit', async () => {
    // The point of the whole route. A clone that came back `active`, or that refused
    // `replaceItems`, would leave A-4 with no way at all to change a price — which is the
    // failure mode immutability is supposed to prevent, arrived at from the other side.
    const service = createPriceListService()
    const clone = await service.clone(
      active.priceListId,
      clonePriceListSchema.parse({ valid_from: clonedFrom }),
      CTX,
    )

    const diff = await service.replaceItems(clone.id, editedMatrix(active), 'apply', CTX)
    expect(diff.changed).toHaveLength(1)
    expect(ratesByClass(await storedItems(clone.id))['regular']).toBe(CHANGED_REGULAR)
    expect(
      ratesByClass(await storedItems(active.priceListId))['regular'],
      'and the priced-and-invoiced original still says what it always said',
    ).toBe(SEEDED.regular)
  })
})

describe('A-4 · a person-specific item is not a matrix cell (R-9, migration 0707)', () => {
  let lookups: LookupsFixture

  beforeEach(async () => {
    lookups = await seedLookupsFixture()
  })

  it('hides a person row from both matrix reads, leaves it alone on an apply, and copies it on a clone', async () => {
    // R-9 (orchestrator rulings v2): `price_list_item.person_id` (0707) widens the live
    // index, and A-4 must learn to ignore person rows. The person row carries the class
    // `editedMatrix` REMOVES (`rest_pay`), so the archive predicate (`person_id IS NULL`)
    // is actually exercised: without it, the apply would archive the person row too.
    const person = await seedPersonFixture({ n: 501 })
    const personItemId = fixtureId('PLITPERSON', 1)
    await ownerPool().query(
      `INSERT INTO price_list_item
         (id, price_list_id, billing_title_id, grade_id, hour_class, person_id, unit_rate, uom)
       VALUES ($1, $2, $3, $4, 'rest_pay', $5, $6::numeric, 'hour')`,
      [
        personItemId,
        lookups.priceListId,
        lookups.billingTitleId,
        lookups.gradeIds[2],
        person.id,
        '9.0000',
      ],
    )

    const service = createPriceListService()

    // (1) BOTH matrix reads are the TITLE cells only — no person row.
    const matrix = await service.items(lookups.priceListId)
    expect(matrix.map((item) => item.hour_class).sort()).toEqual([
      'overtime',
      'regular',
      'rest_pay',
    ])
    expect(matrix, 'the person row is not a fourth cell').toHaveLength(3)

    const page = await service.itemsPage(lookups.priceListId, { page: 1, limit: 50, offset: 0 })
    expect(page.total_row_count, 'itemsPage counts only the title matrix').toBe(3)
    expect(page.rows, 'and returns only the title matrix').toHaveLength(3)

    // (2) The clone copies the person row WITHOUT a primary-key collision: the source still
    // holds a title `rest_pay` cell AND a person `rest_pay` row, and the clone holds both.
    const clone = await service.clone(
      lookups.priceListId,
      clonePriceListSchema.parse({ valid_from: '2027-01-01' }),
      CTX,
    )
    const cloned = await ownerPool().query<{ person_id: string | null; unit_rate: string }>(
      `SELECT person_id, unit_rate::text AS unit_rate
         FROM price_list_item
        WHERE price_list_id = $1 AND archived_at IS NULL AND hour_class = 'rest_pay'
        ORDER BY person_id NULLS FIRST`,
      [clone.id],
    )
    expect(cloned.rows, 'a title rest_pay and a person rest_pay coexist in the clone').toHaveLength(
      2,
    )
    expect(cloned.rows[0]?.person_id).toBeNull()
    expect(cloned.rows[1]?.person_id).toBe(person.id)
    expect(cloned.rows[1]?.unit_rate).toBe('9.0000')

    // (3) An apply drops the title `rest_pay` cell and reprices `regular`, but the person
    // `rest_pay` row is neither rewritten nor archived (`person_id IS NULL` predicates).
    await service.replaceItems(lookups.priceListId, editedMatrix(lookups), 'apply', CTX)
    const after = await ownerPool().query<{ archived_at: string | null; unit_rate: string }>(
      `SELECT archived_at::text AS archived_at, unit_rate::text AS unit_rate
         FROM price_list_item WHERE id = $1`,
      [personItemId],
    )
    expect(after.rows[0]?.archived_at, 'a person row survives an A-4 apply untouched').toBeNull()
    expect(after.rows[0]?.unit_rate).toBe('9.0000')
  })
})
